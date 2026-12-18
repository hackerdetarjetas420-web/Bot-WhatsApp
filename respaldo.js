// Respaldo descargable de los datos del panel (no del código).
// No incluye las sesiones de WhatsApp/Telegram ni la clave de las cookies: al restaurar en otro
// servidor hay que volver a vincular los números.
const fs = require('fs');
const path = require('path');

const ROOT = ['users.json', 'pagos.json', 'solicitudes.json'];
const SESSION = ['config.json', 'mensajes.json', 'pendientes.json', 'bajas.json', 'citas.json', 'catalogo.json', 'estadisticas.json'];
const ID = /^[0-9a-f]{8}$/, PHOTO = /^[0-9a-f]{10}\.(jpg|png|webp)$/;
const MAX_PHOTOS = 30 * 1024 * 1024;

function create(dataDir) {
  const files = {}; let photos = 0, skipped = 0;
  const addJson = rel => { try { files[rel] = JSON.parse(fs.readFileSync(path.join(dataDir, rel), 'utf8')); } catch {} };
  ROOT.forEach(addJson);
  const base = path.join(dataDir, 'sessions');
  for (const id of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    if (!ID.test(id)) continue;
    SESSION.forEach(f => addJson(`sessions/${id}/${f}`));
    const dir = path.join(base, id, 'catalogo');
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (!PHOTO.test(f)) continue;
      const buf = fs.readFileSync(path.join(dir, f));
      if (photos + buf.length > MAX_PHOTOS) { skipped++; continue; }
      photos += buf.length; files[`sessions/${id}/catalogo/${f}`] = buf.toString('base64');
    }
  }
  return { tipo: 'respaldo-multibot', version: 1, fecha: new Date().toISOString(), fotosOmitidas: skipped, files };
}
// Revisa TODO antes de escribir nada. Devuelve { error } o { entries, sessions }.
function check(text) {
  let d; try { d = JSON.parse(text); } catch { return { error: 'Ese archivo no es un respaldo.' }; }
  if (d?.tipo !== 'respaldo-multibot' || d.version !== 1 || !d.files || typeof d.files !== 'object') return { error: 'Ese archivo no es un respaldo de este panel.' };
  const entries = [], ids = new Set(), withConfig = new Set();
  for (const [rel, v] of Object.entries(d.files)) {
    const p = rel.split('/');
    const json = (p.length === 1 && ROOT.includes(rel)) || (p.length === 3 && p[0] === 'sessions' && ID.test(p[1]) && SESSION.includes(p[2]));
    const photo = p.length === 4 && p[0] === 'sessions' && ID.test(p[1]) && p[2] === 'catalogo' && PHOTO.test(p[3]);
    if (!(json && v && typeof v === 'object') && !(photo && typeof v === 'string')) return { error: 'El respaldo trae un archivo que no corresponde: ' + rel.slice(0, 60) };
    if (p[0] === 'sessions') { ids.add(p[1]); if (p[2] === 'config.json') withConfig.add(p[1]); }
    entries.push([rel, json ? JSON.stringify(v) : Buffer.from(v, 'base64')]);
  }
  if (!entries.length || ids.size !== withConfig.size) return { error: 'El respaldo está incompleto.' };
  return { entries, sessions: ids.size };
}
function write(dataDir, entries) {
  for (const [rel, data] of entries) {
    const fp = path.join(dataDir, rel);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp + '.tmp', data, { mode: 0o600 }); fs.renameSync(fp + '.tmp', fp);
  }
}
module.exports = { create, check, write };
