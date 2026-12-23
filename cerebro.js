// Cerebro compartido con Absolute IA: lo que aprende una lo sabe el otro.
// En Render → Environment: ABSOLUTE_IA_TOKEN (el mismo valor que CONECTOR_WHATSAPP_TOKEN en Absolute IA).
// Opcional: ABSOLUTE_IA_URL. Sin token no se conecta y el bot trabaja como siempre.
// Se guarda una copia en disco: si Absolute IA se cae, el bot sigue contestando lo aprendido.
const fs = require('fs');
const path = require('path');

const SYNC_MS = 5 * 60000, AUTH_PAUSE_MS = 30 * 60000;
let file = null, data = { pares: [], lecciones: [], at: 0 }, pausedUntil = 0, lastError = '', syncing = null, rulesCache = null;

const conf = () => ({ url: (process.env.ABSOLUTE_IA_URL || 'https://absolute-ia.onrender.com').trim().replace(/\/+$/, ''), token: (process.env.ABSOLUTE_IA_TOKEN || '').trim() });
const ready = () => conf().token.length >= 32;
const short = (v, n) => String(v || '').trim().slice(0, n);

function init(dataDir) {
  file = path.join(dataDir, 'cerebro.json');
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(v.pares) && Array.isArray(v.lecciones)) data = v; } catch {}
  rulesCache = null;
}
function store() {
  rulesCache = null;
  if (!file) return;
  try { fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('[Cerebro] No se pudo guardar la copia: ' + e.message); }
}
async function call(method, route, body, timeout = 15000) {
  const { url, token } = conf();
  if (!ready() || Date.now() < pausedUntil) return null;
  try {
    const res = await fetch(url + '/conectores/v1/whatsapp' + route, {
      method, signal: AbortSignal.timeout(timeout), redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'AbsoluteData-BotWhatsApp/1.0', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!res.ok) {
      // Con la clave mal, insistir haría que Absolute IA bloquee este servidor: se espera media hora.
      if (res.status === 401 || res.status === 403) pausedUntil = Date.now() + AUTH_PAUSE_MS;
      lastError = res.status === 401 ? 'la clave no coincide' : 'respondió HTTP ' + res.status;
      console.error('[Cerebro] Absolute IA ' + lastError + '.');
      return null;
    }
    const json = await res.json();
    lastError = '';
    return json;
  } catch (e) { lastError = 'no responde'; console.error('[Cerebro] Absolute IA no responde: ' + (e?.message || e)); return null; }
}
async function doSync() {
  const r = await call('GET', '/saber');
  if (!r || !Array.isArray(r.pares) || !Array.isArray(r.lecciones)) return false;
  data = {
    pares: r.pares.filter(p => p && p.id && p.pregunta && p.respuesta).slice(0, 10000).map(p => ({ id: String(p.id), pregunta: short(p.pregunta, 300), respuesta: short(p.respuesta, 2000) })),
    lecciones: r.lecciones.map(x => short(x, 2000)).filter(Boolean).slice(0, 100), at: Date.now()
  };
  store();
  return true;
}
function sync() { return syncing || (syncing = doSync().finally(() => { syncing = null; })); }
function tick() { if (ready() && Date.now() - data.at > SYNC_MS) sync().catch(() => {}); }

// Pregunta que nadie supo contestar. Devuelve el texto o null.
async function ask(text, { context = '', history = [] } = {}) {
  const r = await call('POST', '/preguntar', {
    pregunta: short(text, 500), contexto: String(context).slice(0, 8000).trim(),
    historial: history.slice(-8).filter(h => h.content).map(h => ({ role: h.role, content: short(h.content, 500) || '.' }))
  }, 25000);
  return r && typeof r.respuesta === 'string' && r.respuesta.trim() ? { text: r.respuesta.trim().slice(0, 4000), saved: r.origen === 'conocimiento' } : null;
}
// Solo se llama con respuestas aprobadas por el dueño en el panel. Devuelve el id o null.
async function learn(question, answer) {
  const pregunta = short(question, 300), respuesta = short(answer, 2000);
  if (pregunta.length < 2 || !respuesta) return null;
  const r = await call('POST', '/aprender', { pregunta, respuesta });
  if (!r?.id) return null;
  data.pares = [{ id: String(r.id), pregunta, respuesta }, ...data.pares.filter(p => p.id !== r.id && p.pregunta.toLowerCase() !== pregunta.toLowerCase())];
  store();
  return String(r.id);
}
async function forget(id) {
  const r = await call('POST', '/olvidar', { id });
  if (!r) return false;
  data.pares = data.pares.filter(p => p.id !== id); store();
  return true;
}
// Como reglas del bot (sin comas: separarían la pregunta en pedazos que contestan cosas que no son). Una respuesta aprendida es texto: nunca dispara el envío de archivos.
const plain = t => t.replace(/[¿?¡!,|]+/g, ' ').replace(/\s+/g, ' ').trim();
// "Me hackearon Facebook, ¿qué hago?" también se activa con solo contar el problema.
const problem = q => /^(me|mi|se me|perd[ií])\s[^,]{8,},/i.test(q) ? ',' + plain(q.split(',')[0]) : '';
function rules() {
  return rulesCache || (rulesCache = data.pares.filter(p => !/^(audio|video):/i.test(p.respuesta))
    .map(p => ({ general: true, match: plain(p.pregunta) + problem(p.pregunta), reply: p.respuesta.replace(/\|\|/g, '|') })).filter(r => r.match));
}
const status = () => !ready() ? 'Sin conectar' : lastError ? 'Con falla: ' + lastError : data.at ? 'Conectado' : 'Conectando';
module.exports = { init, tick, sync, ask, learn, forget, rules, ready, status, lessons: () => data.lecciones, pairs: () => data.pares };
