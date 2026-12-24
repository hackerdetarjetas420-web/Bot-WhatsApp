// Solicitudes de ayuda: el cliente le escribe al administrador desde el panel y ve ahí la respuesta.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TYPES = { conocimiento: 'Quiero que mi bot sepa algo más', respuesta: 'Quiero cambiar cómo contesta', falla: 'Algo no funciona', renta: 'Renta o pagos', otro: 'Otra cosa' };
// Las sugerencias se guardan igual, pero tienen su propia pantalla.
const IDEA = 'sugerencia';
const MAX_OPEN = 10, MAX_TOTAL = 500;
let file = null, data = { phone: '', items: [] };

function init(dataDir) {
  file = path.join(dataDir, 'solicitudes.json');
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); data = { phone: String(v.phone || ''), items: Array.isArray(v.items) ? v.items : [] }; } catch {}
}
function save() {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function create({ user, sessionId, label, type, text, noLimit = false }) {
  const t = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
  if (!t) return { error: type === IDEA ? 'Escribe tu sugerencia.' : 'Escribe qué necesitas.' };
  if (!noLimit && data.items.filter(x => x.user === user && !x.done).length >= MAX_OPEN) return { error: 'Ya tienes varias solicitudes abiertas. En cuanto las contestemos puedes mandar más.' };
  const item = { id: crypto.randomBytes(5).toString('hex'), at: Date.now(), user, sessionId, label, type: type === IDEA || Object.hasOwn(TYPES, type) ? type : 'otro', text: t, reply: '', repliedAt: 0, done: false, seen: true };
  data.items.unshift(item);
  if (data.items.length > MAX_TOTAL) { const open = data.items.filter(x => !x.done), done = data.items.filter(x => x.done); data.items = [...open, ...done.slice(0, Math.max(0, MAX_TOTAL - open.length))]; }
  save();
  return { ok: true, item };
}
function answer(id, reply) {
  const it = data.items.find(x => x.id === id);
  if (!it) return { error: 'Esa solicitud ya no existe.' };
  const r = String(reply || '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
  if (r) { it.reply = r; it.repliedAt = Date.now(); it.seen = false; }
  it.done = true; save();
  return { ok: true };
}
const forUser = user => data.items.filter(x => x.user === user && x.type !== IDEA);
const unseen = user => forUser(user).filter(x => !x.seen).length;
function markSeen(user, idea = false) { let ch = false; for (const x of data.items.filter(x => x.user === user && (x.type === IDEA) === idea)) if (!x.seen) { x.seen = true; ch = true; } if (ch) save(); }
module.exports = { TYPES, init, create, answer, forUser, unseen, markSeen,
  all: () => data.items.filter(x => x.type !== IDEA).sort((a, b) => a.done - b.done || b.at - a.at),
  ideas: () => data.items.filter(x => x.type === IDEA).sort((a, b) => a.done - b.done || b.at - a.at),
  openCount: () => data.items.filter(x => !x.done && x.type !== IDEA).length,
  phone: () => data.phone, setPhone: p => { data.phone = p; save(); } };
