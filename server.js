// Votación Fotógrafos Deportivos de Ensenada
// Servidor único estilo OnlyClick: entrypoint server.js, sin dependencias.
// En Vercel: preset Node. Votos en Supabase (tabla separada votacion_votos).
// Sin variables de Supabase usa un archivo local (solo para pruebas locales;
// en Vercel el disco es efímero, por eso en producción van las variables).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const NOMINEES = [
  { key: "raudales-photo-sport", name: "Raudales Photo Sport", initials: "RP", color: "#a855f7" },
  { key: "only-dust", name: "Only Dust", initials: "OD", color: "#f97316" },
  { key: "fotoflash", name: "Fotoflash", initials: "FF", color: "#38bdf8" },
  { key: "runwithsanchez", name: "Runwithsanchez", initials: "RW", color: "#2dd4bf" },
  { key: "brand-onrun", name: "Brand.onrun", initials: "BO", color: "#f43f5e" },
  { key: "cam-panthermx", name: "Cam Panther MX", initials: "CP", color: "#84cc16" },
  { key: "west-run-photo", name: "West Run Photo", initials: "WR", color: "#e2e8f0" },
  { key: "running-miguel", name: "Running Miguel", initials: "RM", color: "#60a5fa" },
  { key: "click-and-run", name: "Click & Run", initials: "CR", color: "#ef4444" },
  { key: "dark-matter-studios", name: "Dark Matter Studios", initials: "DM", color: "#8b5cf6" },
  { key: "ensenada-run", name: "Ensenada.run", initials: "ER", color: "#22c55e" },
  { key: "boltz-sports", name: "Boltz Sports", initials: "BS", color: "#facc15" },
  { key: "rstudios", name: "RStudios", initials: "RS", color: "#d4a017" },
  { key: "foto646", name: "Foto646", initials: "646", color: "#818cf8" },
  { key: "ev-foto-y-video", name: "EV Foto y Video", initials: "EV", color: "#fb7185" },
  { key: "metalens", name: "Metalens", initials: "ML", color: "#fb923c" },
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

// Devuelve [{ nominee_id, fingerprint_hash }]
async function listVotes() {
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_votos?select=nominee_id,fingerprint_hash');
    if (!res.ok) throw new Error('Supabase list ' + res.status);
    return res.json();
  }
  return localRead();
}

async function findVote(fingerprintHash) {
  if (USE_SUPABASE) {
    const res = await sbFetch(
      'votacion_votos?select=nominee_id&fingerprint_hash=eq.' + encodeURIComponent(fingerprintHash) + '&limit=1'
    );
    if (!res.ok) throw new Error('Supabase find ' + res.status);
    const rows = await res.json();
    return rows[0] || null;
  }
  return localRead().find((v) => v.fingerprint_hash === fingerprintHash) || null;
}

// Inserta; si la huella ya existe devuelve { duplicate: true, nominee_id }
async function insertVote(fingerprintHash, nomineeId) {
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_votos', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ fingerprint_hash: fingerprintHash, nominee_id: nomineeId }),
    });
    if (res.status === 409) {
      const existing = await findVote(fingerprintHash);
      return { duplicate: true, nominee_id: existing ? existing.nominee_id : null };
    }
    if (!res.ok) throw new Error('Supabase insert ' + res.status + ' ' + (await res.text()));
    return { duplicate: false, nominee_id: nomineeId };
  }
  const votes = localRead();
  const existing = votes.find((v) => v.fingerprint_hash === fingerprintHash);
  if (existing) return { duplicate: true, nominee_id: existing.nominee_id };
  votes.push({ fingerprint_hash: fingerprintHash, nominee_id: nomineeId, created_at: new Date().toISOString() });
  localWrite(votes);
  return { duplicate: false, nominee_id: nomineeId };
}

async function resultsPayload(fingerprint) {
  const votes = await listVotes();
  const counts = {};
  for (const n of NOMINEES) counts[n.key] = 0;
  for (const v of votes) if (counts[v.nominee_id] !== undefined) counts[v.nominee_id] += 1;
  let myVote = null;
  if (fingerprint) {
    const mine = await findVote(hashFingerprint(fingerprint));
    if (mine) myVote = mine.nominee_id;
  }
  return {
    nominees: NOMINEES.map((n) => ({ ...n, votes: counts[n.key] })),
    totalVotes: votes.length,
    myVote,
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
      const fingerprint = String(args.fingerprint || '');
      if (fingerprint.length < 16 || fingerprint.length > 256) {
        return sendJson(res, 400, { error: 'No se pudo reconocer tu teléfono. Intenta de nuevo.' });
      }
      if (body.action === 'getState') {
        return sendJson(res, 200, { data: await resultsPayload(fingerprint) });
      }
      if (body.action === 'castVote') {
        const nomineeKey = String(args.nomineeKey || '');
        if (!NOMINEE_IDS.has(nomineeKey)) return sendJson(res, 400, { error: 'Ese nominado no existe.' });
        const result = await insertVote(hashFingerprint(fingerprint), nomineeKey);
        return sendJson(res, 200, {
          data: { counted: !result.duplicate, state: await resultsPayload(fingerprint) },
        });
      }
      return sendJson(res, 400, { error: 'Acción no válida.' });
    }
    if (pathname === '/api/results' && req.method === 'GET') {
      return sendJson(res, 200, await resultsPayload(url.searchParams.get('fp') || ''));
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
