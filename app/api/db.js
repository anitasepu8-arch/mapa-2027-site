// api/db.js — mini "base de datos" sobre Vercel Blob.
// Guarda todo el estado en un único JSON (state.json) y expone operaciones
// estilo Firestore: doc(path).get()/.set()/.update(), collection(path).get()
const { put, head } = require('@vercel/blob');

const STATE_KEY = 'mapa2027/state.json';
const OWNER_SECRET = process.env.OWNER_SECRET || '';

function getAt(obj, parts) {
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}
function setAt(obj, parts, value) {
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (typeof cur[p] !== 'object' || cur[p] === null) cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}
function mergeAt(obj, parts, patch) {
  const existing = getAt(obj, parts);
  const base = (existing && typeof existing === 'object') ? existing : {};
  setAt(obj, parts, Object.assign({}, base, patch));
}

async function loadState() {
  try {
    const info = await head(STATE_KEY, { token: process.env.BLOB_READ_WRITE_TOKEN }).catch(() => null);
    if (!info) return {};
    const res = await fetch(info.url, { cache: 'no-store' });
    if (!res.ok) return {};
    return await res.json();
  } catch (e) {
    return {};
  }
}
async function saveState(state) {
  await put(STATE_KEY, JSON.stringify(state), {
    access: 'public',
    contentType: 'application/json',
    token: process.env.BLOB_READ_WRITE_TOKEN,
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

// Reglas simples de permiso: una participante (uid) solo puede escribir
// en sus propias rutas (data/users/<uid>/..., participantes/<uid>, entregas/<uid>_d*).
// Operaciones de "collection" (listar todo) y comentario_ana requieren el owner_token.
function canWrite(path, uid, ownerToken) {
  if (OWNER_SECRET && ownerToken === OWNER_SECRET) return true;
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'data' && parts[1] === 'users' && parts[2] === uid) return true;
  if (parts[0] === 'participantes' && parts[1] === uid) return true;
  if (parts[0] === 'entregas' && parts[1] && parts[1].startsWith(uid + '_d')) return true;
  return false;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const { op, path, data, patch, uid, ownerToken } = body;

  if (!op || !path) { res.status(400).json({ error: 'missing op/path' }); return; }

  const parts = path.split('/').filter(Boolean);
  const state = await loadState();

  if (op === 'get') {
    const val = getAt(state, parts);
    res.status(200).json({ exists: val !== undefined, data: val !== undefined ? val : null });
    return;
  }

  if (op === 'getCollection') {
    if (!OWNER_SECRET || ownerToken !== OWNER_SECRET) { res.status(403).json({ error: 'forbidden' }); return; }
    const val = getAt(state, parts) || {};
    const docs = Object.keys(val).map(id => ({ id, _data: val[id] }));
    res.status(200).json({ docs });
    return;
  }

  if (op === 'set' || op === 'update') {
    if (!canWrite(path, uid, ownerToken)) { res.status(403).json({ error: 'forbidden' }); return; }
    if (op === 'set') setAt(state, parts, data);
    else mergeAt(state, parts, patch);
    await saveState(state);
    res.status(200).json({ ok: true });
    return;
  }

  res.status(400).json({ error: 'unknown op' });
};
