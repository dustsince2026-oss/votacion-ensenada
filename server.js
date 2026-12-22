// Votación Fotógrafos Deportivos de Ensenada
// Cada dispositivo elige su top 3: tres votos que valen igual, un solo envío.
// Servidor único estilo OnlyClick: entrypoint server.js, sin dependencias.
// En Vercel: preset Node. Votos en Supabase (tabla separada votacion_votos,
// una fila por dispositivo con nominee_ids de exactamente 3 nominados).
// Candado doble sin cuentas: huella estable del aparato y token guardado
// en el dispositivo (localStorage/cookie); si coincide cualquiera de los
// dos, el envío se rechaza como ya votado.
// Sin variables de Supabase usa un archivo local (solo para pruebas locales;
// en Vercel el disco es efímero, por eso en producción van las variables).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Logos reales de los 20 nominados en public/logos/<clave>.jpg.
const NOMINEES = [
  { key: "raudales-photo-sport", name: "Raudales Photo Sport", initials: "RP", color: "#a855f7", logo: "/logos/raudales-photo-sport.jpg" },
  { key: "only-dust", name: "Only Dust", initials: "OD", color: "#f97316", logo: "/logos/only-dust-original.jpg" },
  { key: "fotoflash", name: "Fotoflash", initials: "FF", color: "#38bdf8", logo: "/logos/fotoflash.jpg" },
  { key: "runwithsanchez", name: "Runwithsanchez", initials: "RW", color: "#2dd4bf", logo: "/logos/runwithsanchez.jpg" },
  { key: "brand-onrun", name: "Brand.onrun", initials: "BO", color: "#f43f5e", logo: "/logos/brand-onrun.jpg" },
  { key: "cam-panthermx", name: "Cam Panther MX", initials: "CP", color: "#84cc16", logo: "/logos/cam-panthermx.jpg" },
  { key: "west-run-photo", name: "West Run Photo", initials: "WR", color: "#e2e8f0", logo: "/logos/west-run-photo.jpg" },
  { key: "running-miguel", name: "Running Miguel", initials: "RM", color: "#60a5fa", logo: "/logos/running-miguel.jpg" },
  { key: "click-and-run", name: "Click & Run", initials: "CR", color: "#ef4444", logo: "/logos/click-and-run.jpg" },
  { key: "dark-matter-studios", name: "Dark Matter Studios", initials: "DM", color: "#8b5cf6", logo: "/logos/dark-matter-studios.jpg" },
  { key: "ensenada-run", name: "Ensenada.run", initials: "ER", color: "#22c55e", logo: "/logos/ensenada-run.jpg" },

  { key: "rstudios", name: "RStudios", initials: "RS", color: "#d4a017", logo: "/logos/rstudios.jpg" },
  { key: "foto646", name: "Foto646", initials: "646", color: "#818cf8", logo: "/logos/foto646.jpg" },
  { key: "ev-foto-y-video", name: "EV Foto y Video", initials: "EV", color: "#fb7185", logo: "/logos/ev-foto-y-video.jpg" },
  { key: "metalens", name: "Metalens", initials: "ML", color: "#fb923c", logo: "/logos/metalens.jpg" },
  { key: "agp", name: "Agp", initials: "AGP", color: "#ea580c", logo: "/logos/agp.jpg" },
  { key: "podio-media-mx", name: "Podio media mx", initials: "PM", color: "#f59e0b", logo: "/logos/podio-media-mx.jpg" },
  { key: "trote-ligero", name: "Trote ligero", initials: "TL", color: "#14b8a6", logo: "/logos/trote-ligero.jpg" },
  { key: "atzin-photghappy", name: "Atzin photghappy", initials: "AP", color: "#0284c7", logo: "/logos/atzin-photghappy.jpg" },
  { key: "siguiendo-la-huella", name: "Siguiendo la Huella", initials: "SH", color: "#5b21b6", logo: "/logos/siguiendo-la-huella.jpg" },
];
const NOMINEE_IDS = new Set(NOMINEES.map((n) => n.key));

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);
const LOCAL_FILE = process.env.VOTES_FILE || path.join(__dirname, 'data-votes.json');
const SALT = process.env.FINGERPRINT_SALT || 'votacion-ensenada';

function hashFingerprint(fp) {
  return crypto.createHash('sha256').update(SALT + ':' + String(fp)).digest('hex');
}

function hashDeviceToken(token) {
  return crypto.createHash('sha256').update(SALT + ':token:' + String(token)).digest('hex');
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

// Huella y/o token: basta uno válido. Lo que no cumpla formato se trata
// como ausente; sin ninguno válido no se puede reconocer el dispositivo.
function deviceIdentity(args) {
  const fingerprint = typeof args.fingerprint === 'string' ? args.fingerprint : '';
  const token = typeof args.deviceToken === 'string' ? args.deviceToken : '';
  return {
    fingerprintHash: fingerprint.length >= 16 && fingerprint.length <= 256
      ? hashFingerprint(fingerprint)
      : null,
    tokenHash: TOKEN_PATTERN.test(token) ? hashDeviceToken(token) : null,
  };
}

// ---------- Almacenamiento ----------
async function sbFetch(pathname, options = {}) {
  const res = await fetch(SUPABASE_URL + '/rest/v1/' + pathname, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  return res;
}

function localRead() {
  try {
    return JSON.parse(fs.readFileSync(LOCAL_FILE, 'utf8'));
  } catch {
    return [];
  }
}
function localWrite(votes) {
  fs.writeFileSync(LOCAL_FILE, JSON.stringify(votes, null, 2));
}

// Devuelve [{ nominee_ids }]: una fila por dispositivo. Los hashes no
// salen del servidor.
async function listVotes() {
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_votos?select=nominee_ids');
    if (!res.ok) throw new Error('Supabase list ' + res.status);
    return res.json();
  }
  return localRead();
}

function nomineeIdsOf(row) {
  if (!row) return [];
  if (Array.isArray(row.nominee_ids)) return row.nominee_ids;
  // Compatibilidad con archivos locales de la versión de un voto.
  return row.nominee_id ? [row.nominee_id] : [];
}

// Busca el voto de este dispositivo por huella O por token: si coincide
// cualquiera de los dos, ya votó.
async function findVote(identity) {
  const { fingerprintHash, tokenHash } = identity;
  if (!fingerprintHash && !tokenHash) return null;
  if (USE_SUPABASE) {
    const conditions = [];
    if (fingerprintHash) conditions.push('fingerprint_hash.eq.' + fingerprintHash);
    if (tokenHash) conditions.push('token_hash.eq.' + tokenHash);
    const filter = conditions.length === 1
      ? conditions[0].replace('.eq.', '=eq.')
      : 'or=(' + conditions.join(',') + ')';
    const res = await sbFetch('votacion_votos?select=nominee_ids&' + filter + '&limit=1');
    if (!res.ok) throw new Error('Supabase find ' + res.status);
    const rows = await res.json();
    return rows[0] || null;
  }
  return localRead().find((v) =>
    (fingerprintHash && v.fingerprint_hash === fingerprintHash) ||
    (tokenHash && v.token_hash === tokenHash)
  ) || null;
}

// Inserta los 3 votos en una sola fila. Primero se busca por huella o
// token; los índices únicos de ambos hashes en la base garantizan un
// solo envío por dispositivo también ante envíos simultáneos.
async function insertVotes(identity, nomineeIds) {
  const existing = await findVote(identity);
  if (existing) return { duplicate: true, nominee_ids: nomineeIdsOf(existing) };
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_votos', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        fingerprint_hash: identity.fingerprintHash,
        token_hash: identity.tokenHash,
        nominee_ids: nomineeIds,
      }),
    });
    if (res.status === 409) {
      const raced = await findVote(identity);
      return { duplicate: true, nominee_ids: nomineeIdsOf(raced) };
    }
    if (!res.ok) throw new Error('Supabase insert ' + res.status + ' ' + (await res.text()));
    return { duplicate: false, nominee_ids: nomineeIds };
  }
  const votes = localRead();
  votes.push({
    fingerprint_hash: identity.fingerprintHash,
    token_hash: identity.tokenHash,
    nominee_ids: nomineeIds,
    created_at: new Date().toISOString(),
  });
  localWrite(votes);
  return { duplicate: false, nominee_ids: nomineeIds };
}

async function resultsPayload(identity) {
  const submissions = await listVotes();
  const counts = {};
  for (const n of NOMINEES) counts[n.key] = 0;
  let totalVotes = 0;
  for (const row of submissions) {
    for (const id of nomineeIdsOf(row)) {
      if (counts[id] !== undefined) {
        counts[id] += 1;
        totalVotes += 1;
      }
    }
  }

  // Solo los lugares 1 al 5 llevan votos/porcentaje (1-3 en verde, 4-5
  // en rojo en la página). El ocultamiento se hace aquí: los conteos del
  // 6to en adelante nunca llegan a la página. Empates en un lugar visible
  // se muestran todos; sin votos no hay lugares visibles.
  const ranked = NOMINEES.map((n, index) => {
    const votes = counts[n.key];
    const rank = votes > 0 ? 1 + NOMINEES.filter((other) => counts[other.key] > votes).length : null;
    const visible = rank !== null && rank <= 5;
    return {
      ...n,
      votes: visible ? votes : null,
      percent: visible && totalVotes > 0 ? Math.round((votes / totalVotes) * 1000) / 10 : null,
      rank: visible ? rank : null,
      _index: index,
      _visible: visible,
    };
  });
  const top = ranked.filter((n) => n._visible).sort((a, b) => a.rank - b.rank || a._index - b._index);
  // El resto conserva el orden original de nominados, para que su posición
  // tampoco revele quién va arriba o abajo fuera del top 5.
  const rest = ranked.filter((n) => !n._visible).sort((a, b) => a._index - b._index);
  const nominees = [...top, ...rest].map(({ _index, _visible, ...n }) => n);

  let myVotes = [];
  if (identity && (identity.fingerprintHash || identity.tokenHash)) {
    const mine = await findVote(identity);
    if (mine) myVotes = nomineeIdsOf(mine).filter((id) => NOMINEE_IDS.has(id));
  }
  return {
    nominees,
    totalVotes,
    totalVoters: submissions.length,
    myVotes,
  };
}

// ---------- HTTP ----------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 16384) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
};

async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  try {
    if (pathname === '/actions' && req.method === 'POST') {
      const body = await readBody(req);
      const args = body.args || {};
      const identity = deviceIdentity(args);
      if (!identity.fingerprintHash && !identity.tokenHash) {
        return sendJson(res, 400, { error: 'No se pudo reconocer tu teléfono. Intenta de nuevo.' });
      }
      if (body.action === 'getState') {
        return sendJson(res, 200, { data: await resultsPayload(identity) });
      }
      if (body.action === 'castVote') {
        const nomineeKeys = Array.isArray(args.nomineeKeys) ? args.nomineeKeys.map(String) : [];
        if (nomineeKeys.length !== 3) {
          return sendJson(res, 400, { error: 'Elige exactamente 3 nominados para votar.' });
        }
        if (new Set(nomineeKeys).size !== 3) {
          return sendJson(res, 400, { error: 'No puedes repetir nominado: elige 3 distintos.' });
        }
        if (nomineeKeys.some((key) => !NOMINEE_IDS.has(key))) {
          return sendJson(res, 400, { error: 'Ese nominado no existe.' });
        }
        const result = await insertVotes(identity, nomineeKeys);
        return sendJson(res, 200, {
          data: { counted: !result.duplicate, state: await resultsPayload(identity) },
        });
      }
      return sendJson(res, 400, { error: 'Acción no válida.' });
    }
    if (pathname === '/api/results' && req.method === 'GET') {
      const identity = deviceIdentity({
        fingerprint: url.searchParams.get('fp') || '',
        deviceToken: url.searchParams.get('token') || '',
      });
      return sendJson(res, 200, await resultsPayload(identity));
    }
    if (pathname.startsWith('/logos/') && req.method === 'GET') {
      const name = path.basename(pathname);
      const full = path.join(__dirname, 'public', 'logos', name);
      if (name.endsWith('.jpg') && fs.existsSync(full)) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
        return res.end(fs.readFileSync(full));
      }
    }
    if (pathname.startsWith('/assets/') && req.method === 'GET') {
      const name = path.basename(pathname);
      const full = path.join(__dirname, 'public', 'assets', name);
      if (fs.existsSync(full)) {
        const type = name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' });
        return res.end(fs.readFileSync(full));
      }
    }
    const file = STATIC[pathname];
    if (file && req.method === 'GET') {
      const full = path.join(__dirname, 'public', file[0]);
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'public, max-age=300' });
      return res.end(fs.readFileSync(full));
    }
    return sendJson(res, 404, { ok: false, error: 'No encontrado.' });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { ok: false, error: 'Algo falló. Intenta de nuevo.' });
  }
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  http.createServer(handleRequest).listen(port, () => {
    console.log('Votación Ensenada en http://localhost:' + port + (USE_SUPABASE ? ' (Supabase)' : ' (archivo local)'));
  });
}

module.exports = handleRequest;
module.exports.NOMINEES = NOMINEES;


// PAUSA TEMPORAL (2026-12-22) por sospecha de trampa: se rechazan nuevos votos
// en el servidor. Los votos existentes NO se borran ni se modifican.
// Para reanudar, elimina este bloque.
handleVote = async (req, res) => sendJson(res, 403, { ok: false, error: 'Votación pausada temporalmente' });

// Corrección de la pausa: el voto entra por POST /actions (castVote) e insertVotes.
// Se bloquea la inserción y la API responde 403; no se borra ningún voto existente.
const _sendJsonOriginalPausa = sendJson;
let _rechazosPausa = 0;
insertVotes = async () => { _rechazosPausa += 1; throw new Error('Votación pausada temporalmente'); };
sendJson = (res, status, obj) => {
  if (status === 500 && _rechazosPausa > 0) {
    _rechazosPausa -= 1;
    return _sendJsonOriginalPausa(res, 403, { ok: false, error: 'Votación pausada temporalmente' });
  }
  return _sendJsonOriginalPausa(res, status, obj);
};
