// Votación Fotógrafos Deportivos de Ensenada
// Cada dispositivo elige su top 3: tres votos que valen igual, un solo envío.
// Servidor único estilo OnlyClick: entrypoint server.js, sin dependencias.
// En Vercel: preset Node. Votos en Supabase (tabla separada votacion_votos,
// una fila por dispositivo con nominee_ids de exactamente 3 nominados).
// Candado sin cuentas SOLO por token único guardado en cada navegador
// en el dispositivo (localStorage/cookie). La huella/fingerprint NO se usa:
// dos personas con el mismo modelo dan la misma huella y se bloquearían sin votar.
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


function hashDeviceToken(token) {
  return crypto.createHash('sha256').update(SALT + ':token:' + String(token)).digest('hex'); } function normalizeWhatsapp(v) { let d = String(v || '').replace(/\D/g, ''); if (d.length === 13 && d.startsWith('521')) d = d.slice(3); else if (d.length === 12 && d.startsWith('52')) d = d.slice(2); return /^[2-9]\d{9}$/.test(d) ? d : ''; } function hashWhatsapp(d) { return 'wa:' + crypto.createHash('sha256').update(SALT + ':wa:' + d).digest('hex'); } async function findVoteByWhatsapp(h) { if (!h) return null; if (USE_SUPABASE) { const res = await sbFetch('votacion_votos?select=nominee_ids&fingerprint_hash=eq.' + encodeURIComponent(h) + '&limit=1'); if (!res.ok) throw new Error('Supabase GET failed: ' + res.status); const rows = await res.json(); return rows && rows[0] ? rows[0] : null; } return localRead().find((v) => v.fingerprint_hash === h) || null; } function unusedWhatsappAnchor() {
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

// Solo el token único del navegador identifica el voto. Un token con
// formato inválido se trata como ausente y no puede votar ni reconocerse.
function deviceIdentity(args) {
  // args.fingerprint se ignora a propósito: la huella NO bloquea (ver arriba).
  const token = typeof args.deviceToken === 'string' ? args.deviceToken : '';
  return {
    fingerprintHash: null, // siempre null: no se busca ni se guarda huella
      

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
    const all = []; for (let offset = 0; ; offset += 1000) { const res = await sbFetch('votacion_votos?select=nominee_ids,fingerprint_hash&order=id.asc&limit=1000&offset=' + offset);
    if (!res.ok) throw new Error('Supabase list ' + res.status);
    const page = await res.json(); all.push(...page); if (page.length < 1000) break; } return all;
  }
  return localRead();
}

function nomineeIdsOf(row) {
  if (!row) return [];
  if (Array.isArray(row.nominee_ids)) return row.nominee_ids;
  // Compatibilidad con archivos locales de la versión de un voto.
  return row.nominee_id ? [row.nominee_id] : [];
}

// Busca el voto de este navegador SOLO por su token único: si coincide,
// ya votó. La huella nunca se consulta.
async function findVote(identity) {
  const { tokenHash } = identity;
  if (!tokenHash) return null;
  if (USE_SUPABASE) {
    const conditions = [];
    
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
    
    (tokenHash && v.token_hash === tokenHash)
  ) || null;
}

// Inserta los 3 votos en una sola fila. Primero se busca SOLO por token;
// el índice único de token_hash en la base garantiza un
// solo envío por navegador también ante envíos simultáneos. Los votos
async function insertVotes(identity, nomineeIds, whatsappHash) {
  const existing = await findVote(identity);
  if (existing) return { duplicate: true, nominee_ids: nomineeIdsOf(existing) }; const waExisting = await findVoteByWhatsapp(whatsappHash); if (waExisting) return { duplicate: true, duplicateWhatsapp: true, nominee_ids: [] };
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_votos', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        fingerprint_hash: whatsappHash || null, // la huella no se guarda ni bloquea; null no choca con el índice único
        token_hash: identity.tokenHash,
        nominee_ids: nomineeIds,
      }),
    });
    if (res.status === 409) {
      const waRaced = await findVoteByWhatsapp(whatsappHash); if (waRaced) return { duplicate: true, duplicateWhatsapp: true, nominee_ids: [] }; const raced = await findVote(identity);
      return { duplicate: true, nominee_ids: nomineeIdsOf(raced) };
    }
    if (!res.ok) throw new Error('Supabase insert ' + res.status + ' ' + (await res.text()));
    return { duplicate: false, nominee_ids: nomineeIds };
  }
  const votes = localRead();
  votes.push({
    fingerprint_hash: whatsappHash || null, // la huella no se guarda ni bloquea; null no choca con el índice único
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

  // Solo el top 10 lleva votos/porcentaje y lugar visibles; del 11.º al
  // 20.º van ocultos. El conteo interno sigue completo, incluidas las
  // boletas de premio guardadas en votacion_votos, para que totalVotes
  // cuadre; sin votos tampoco hay lugar visible.
  const ranked = NOMINEES.map((n, index) => {
    const votes = counts[n.key];
    const rank = votes > 0 ? 1 + NOMINEES.filter((other) => counts[other.key] > votes).length : null;
    const visible = rank !== null && rank <= 10;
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
  // El resto conserva el orden
  // original; ahí quedan los nominados fuera del top 10.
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
    totalVoters: submissions.filter((s) => !String(s.fingerprint_hash || '').startsWith('premio-running-addiction-')).length,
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
      /* PAUSA TEMPORAL 23 dic 2026 por orden de Orlan */ if (body.action === 'castVote') { return sendJson(res, 403, { ok: false, error: 'Votación pausada temporalmente' }); } if (body.action === 'castVote' && !identity.tokenHash) { // token solo al votar; getState sin token = visitante nuevo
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
        const existingVote = await findVote(identity); if (existingVote) return sendJson(res, 200, { data: { counted: false, alreadyVoted: true, state: await resultsPayload(identity) } }); const whatsapp = normalizeWhatsapp(args.whatsapp); if (!whatsapp) return sendJson(res, 400, { ok: false, error: 'Escribe tu WhatsApp a 10 dígitos para votar. Solo se permite un voto por número.' }); const antiBotError = await antiBotCheck(req, args); if (antiBotError) return sendJson(res, 400, { ok: false, error: antiBotError }); const result = await insertVotes(identity, nomineeKeys, hashWhatsapp(whatsapp)); if (result.duplicateWhatsapp) return sendJson(res, 400, { ok: false, error: 'Ese número de WhatsApp ya votó. Solo se permite un voto por número.' });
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

// ---------- Anti-bots: Turnstile + límite por minuto ----------
// Límite generoso por IP (redes compartidas de un evento no se bloquean):
// máximo 10 intentos de voto por minuto desde la misma IP.
const VOTE_RATE_LIMIT = 10;
const VOTE_RATE_WINDOW_MS = 60000;
const voteAttemptsByIp = new Map();
function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
}
function voteRateLimited(req) {
  const now = Date.now();
  const ip = clientIp(req);
  const recent = (voteAttemptsByIp.get(ip) || []).filter((t) => now - t < VOTE_RATE_WINDOW_MS);
  recent.push(now);
  voteAttemptsByIp.set(ip, recent);
  if (voteAttemptsByIp.size > 5000) {
    for (const [k, v] of voteAttemptsByIp) if (!v.length || now - v[v.length - 1] >= VOTE_RATE_WINDOW_MS) voteAttemptsByIp.delete(k);
  }
  return recent.length > VOTE_RATE_LIMIT;
}
async function verifyTurnstile(req, token) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) { console.error('TURNSTILE_SECRET_KEY no configurada; se permite votar'); return true; }
  if (!token || typeof token !== 'string') return false;
  try {
    const body = new URLSearchParams({ secret, response: token, remoteip: clientIp(req) });
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(5000) });
    const data = await r.json();
    if (data && data.success) return true;
    const codes = (data && data['error-codes']) || [];
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
      console.error('Turnstile mal configurado en el servidor; se permite votar', codes);
      return true;
    }
    return false;
  } catch (e) {
    console.error('No se pudo verificar Turnstile; se permite votar', e && e.message);
    return true;
  }
}
async function antiBotCheck(req, args) {
  if (voteRateLimited(req)) return 'Demasiados intentos de voto. Espera un minuto e inténtalo de nuevo.';
  if (!(await verifyTurnstile(req, args && args.captchaToken))) return 'Completa la verificación anti-bots y vuelve a tocar Confirmar mi top 3.';
  return '';
}
