// Una "Session" = un número de WhatsApp conectado, con su propia sesión, grupos, reglas,
// mensaje a contactos y renta (fecha de vencimiento). El bot maneja muchas a la vez.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, Browsers, downloadMediaMessage
} = require('@whiskeysockets/baileys');
const { parseContacts, fillTemplate } = require('./contacts');
const { loadKnowledge, loadKnowledgeFiles } = require('./knowledge');
const ia = require('./ia');
const cerebro = require('./cerebro');
const { RULE: ia_RULE, askAI } = ia;
const tgUser = require('./telegram-user');
const perfil = require('./perfil');
const agenda = require('./agenda');
// Caché de conocimiento. La clave '*' es la general (conocimiento*.txt de la raíz).
// Un número con "knowledgeFile" carga SOLO sus archivos, aislado del resto.
const KB_CACHE = new Map();
function kbGeneral() {
  if (!KB_CACHE.has('*')) KB_CACHE.set('*', loadKnowledge(__dirname));
  return KB_CACHE.get('*');
}
function kbForFiles(names) {
  const clean = names.map(s => String(s).trim()).filter(Boolean);
  const key = clean.map(s => s.toLowerCase()).sort().join('|');
  if (!key) return kbGeneral();
  if (!KB_CACHE.has(key)) KB_CACHE.set(key, loadKnowledgeFiles(__dirname, clean));
  return KB_CACHE.get(key);
}

const KB_OFFICIAL = 'kb-bot.txt';
const KB_OFFICIAL_AI = 'MUY IMPORTANTE: en este número eres el asistente del bot de WhatsApp y de las eSIM que lo activan. Habla solo de eso como producto; no te presentes como empresa de desarrollo de software ni de ciberseguridad y no ofrezcas esos servicios, aunque otra instrucción lo diga. Las preguntas de cultura general sí contéstalas, breve. Si no sabes un dato del bot (precio, plazo o función), no lo inventes: di que escriban "quiero hablar con una persona".';
const KB_PHONE = '+52 984 397 4014';   // si todavía no se elige número oficial
const DAY = 24 * 60 * 60 * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const digits = s => String(s || '').replace(/\D/g, '');
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const reEscape = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Siempre desde el inicio de una palabra ("cita" no debe activarse con "solicitar").
// De 1-3 letras: palabra completa. Más largas: se permite terminación (para plurales).
const matchTerm = (low, term) => new RegExp(
  (/^[a-z0-9]/.test(term) ? '(^|[^a-z0-9])' : '') + reEscape(term) + (term.length <= 3 ? '($|[^a-z0-9])' : '')).test(low);
// Palabra completa (con plural opcional): para groserías, donde un pedazo de palabra no cuenta.
const matchWhole = (low, term) => new RegExp('(^|[^a-z0-9])' + reEscape(term) + '(s|es)?($|[^a-z0-9])').test(low);

// ---- Comprensión sin IA: sinónimos, errores de escritura y memoria del tema ----
// La primera palabra de cada grupo es la "canónica"; las demás se convierten a ella.
const SYN_GROUPS = [
  ['precio', 'costo', 'cuesta', 'cuestan', 'cuanto sale', 'cuanto cobran', 'cuanto es', 'tarifa', 'tarifas', 'valor', 'precios', 'costos', 'cotizacion', 'cotizar', 'presupuesto'],
  ['cita', 'agendar', 'reservar', 'reservacion', 'turno', 'apartar', 'citas'],
  ['horario', 'horarios', 'a que hora', 'hora de atencion', 'cuando abren', 'cuando atienden', 'abierto'],
  ['ubicacion', 'direccion', 'donde estan', 'donde quedan', 'donde se ubican', 'domicilio', 'como llegar'],
  ['telefono', 'numero', 'celular', 'whatsapp', 'contacto'],
  ['servicio', 'servicios', 'tratamientos', 'que ofrecen', 'que hacen', 'que manejan'],
  ['pago', 'pagos', 'tarjeta', 'efectivo', 'transferencia', 'formas de pago', 'metodos de pago'],
  ['promocion', 'promociones', 'oferta', 'ofertas', 'descuento', 'descuentos', 'promo', 'promos']
];
const SYN_MAP = (() => {
  const list = [];
  for (const g of SYN_GROUPS) for (const w of g.slice(1)) list.push([w, g[0]]);
  return list.sort((a, b) => b[0].length - a[0].length);   // frases largas primero
})();
const STOPWORDS = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'en', 'y', 'o', 'a', 'al', 'por', 'para', 'con', 'que', 'es', 'me', 'mi', 'su', 'se', 'lo', 'le', 'quiero', 'quisiera', 'necesito', 'saber', 'tienen', 'hay', 'ya']);
const GENERIC_WORDS = new Set(['precio', 'cita', 'horario', 'ubicacion', 'telefono', 'servicio', 'pago', 'promocion', 'hola', 'gracias', 'info', 'informacion']);
// Palabras que no dicen de qué tema se habla: no cuentan al medir qué tan específica es una coincidencia.
const FILLER = new Set(['cuanto', 'cuanta', 'cuantos', 'cuantas', 'cual', 'cuando', 'como', 'donde', 'hacer', 'hacen', 'hola', 'buenas']);
const canon = t => {
  let x = ' ' + norm(t).replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  for (const [from, to] of SYN_MAP) x = x.split(' ' + from + ' ').join(' ' + to + ' ');
  return x.trim();
};
const tokens = t => canon(t).split(' ').filter(w => w && !STOPWORDS.has(w));
// Distancia de edición con tope (para "presio", "ortodonsia", "kiero"...)
const lev = (a, b, max) => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
// Suena igual aunque se escriba distinto: "sita" = "cita", "bernes" = "viernes", "kiero" = "quiero"
const phon = w => w.replace(/qu/g, 'k').replace(/c(?=[aoulr])/g, 'k').replace(/c/g, 's').replace(/z/g, 's').replace(/v/g, 'b').replace(/h/g, '').replace(/ll/g, 'y').replace(/ñ/g, 'n').replace(/(.)\1+/g, '$1');
const wordMatch = (qw, tw) => {
  if (qw === tw) return true;
  if (qw.length >= 3 && tw.length >= 3 && phon(qw) === phon(tw)) return true;
  if (tw.length < 5 || qw.length < 4) return false;            // palabras cortas: solo exactas
  const max = tw.length >= 9 ? 2 : 1;
  return lev(qw, tw, max) <= max;
};
// Elige la mejor regla. Gana la que cubre más palabras del tema ("precio de una página" → precio+página,
// no solo precio); en empate, la coincidencia exacta y luego la más larga. Si el mensaje es corto
// ("¿y cuánto cuesta?"), usa el tema de la conversación (ctx) para completar lo que falta.
// Cultura general (r.general, viene de Absolute IA): nunca le gana a una frase del negocio ("quiero una página")
// y una definición ("¿Qué es una eSIM?") solo contesta si preguntan qué es, no a quien quiere comprar.
const ASKS_MEANING = /\b(que|q|k) (es|son|significa|quiere decir)\b|\b(significado|definicion)\b/;
const WANTS = /\b(quiero|quisiera|necesito|ocupo|busco|venden|vendes|tienen|tienes|manejan|hacen|haces|compro|comprar|contratar|cotizar|cotizacion|cuanto cuesta|precio)\b/;
const DEFINITION = /^que (es|son|significa)\b/;
function findRule(rules, text, ctx) {
  const low = norm(text);
  const qWords = tokens(text);
  const useCtx = !ASKS_MEANING.test(low) && Array.isArray(ctx) && ctx.length && qWords.length > 0 && qWords.length <= 6;   // "¿qué es X?" ya trae su tema
  const plain = low.replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const asks = ASKS_MEANING.test(plain), wants = !asks && WANTS.test(plain), skipDefs = !asks && (wants || qWords.length > 1);
  let best = null, bestScore = 0;
  for (const r of rules) {
    if (!r.match) continue;
    if (r.general && skipDefs && DEFINITION.test(norm(r.match))) continue;
    for (const raw of String(r.match).split(/[,|]/)) {
      const term = norm(raw.trim());
      if (!term) continue;
      let score = 0;
      const tw = tokens(term);
      const topic = Math.max(1, new Set(tw.filter(w => !FILLER.has(w))).size) * 10000;
      if (matchTerm(low, term)) {                                            // coincidencia exacta
        score = topic + 2000 + term.length;
        if (!r.general && wants && term.split(' ').length > 1 && topic >= 20000) score += 1000000;   // frase del negocio tal cual
      }
      else {
        if (!tw.length) continue;
        let fromText = 0, fromCtx = 0, ok = true;
        for (const w of tw) {
          if (qWords.some(q => wordMatch(q, w))) fromText++;
          else if (useCtx && ctx.includes(w)) fromCtx++;
          else { ok = false; break; }
        }
        if (!ok || !fromText) continue;
        score = topic + (fromCtx ? 0 : 1000) + term.length;                  // lo que dijo pesa más que el tema anterior
      }
      if (score > bestScore) { bestScore = score; best = r; }
    }
  }
  return best;
}
const topicWordsOf = rule => {
  for (const raw of String(rule.match || '').split(/[,|]/)) {
    const w = tokens(raw).filter(x => x.length >= 4 && !GENERIC_WORDS.has(x));
    if (w.length) return w;
  }
  return [];
};
// Le quita las groserías al mensaje para ver si, además, trae una pregunta.
const withoutRude = (text, words) => String(text).split(/\s+/).filter(w => { const n = norm(w).replace(/[^a-z0-9ñ]+/g, ''); return !n || !words.some(r => matchWhole(n, r)); }).join(' ').trim();
const ASKS_RE = /\b(cuanto|cuanta|cuantos|cuesta|cuestan|precio|precios|costo|donde|cuando|horario|que hora|tienen|venden|hacen|aceptan|abren|cierran|cita|pedido|informacion)\b/;
const today = () => new Date().toLocaleDateString('es-MX', { timeZone: 'America/Cancun' });
let cachedVersion = null;
async function waVersion() {
  if (cachedVersion && Date.now() - cachedVersion.at < 6 * 60 * 60 * 1000) return cachedVersion.version;
  try { const { version } = await fetchLatestBaileysVersion(); cachedVersion = { version, at: Date.now() }; return version; }
  catch { return cachedVersion?.version; }
}

// Groserías/insultos para la regla de respeto (detección, no se usan para responder así).
const DEFAULT_RUDE = ['pendejo','pendeja','pendejos','estupido','estupida','idiota','imbecil','tarado','baboso','menso','mensa',
  'puto','puta','putos','putas','pinche','pinches','culero','culera','cabron','cabrona','cabrones','mamada','mamadas',
  'chinga','chingas','chinga tu','chingada','chingado','verga','vergas','joto','jotos','marica','maricon','maricones',
  'mierda','malparido','gonorrea','hijo de puta','hija de puta','hijo de perra','hdp','vrg','ctm','pndj','mrd','estupidez','estupideces'];

const OLD_NOTICE = '📢 Aviso del grupo: mantengamos el orden y respetemos las reglas.';
const DEFAULTS = {
  name: '', client: '', notes: '', phone: '',
  createdAt: 0, expiresAt: 0, active: true,
  groupJids: [], intervalMinutes: 60,
  scheduledMessage: '',
  enabled: true, modEnabled: false, blockedWords: [], blockLinks: true, maxMessagesPerWindow: 6, windowSeconds: 10,
  warningsBeforeKick: 1, adminNumbers: [], profileStatus: '',
  kickMessage: '🚨 EXPULSIÓN AUTOMÁTICA\n═══════════════════\n\n👤 Usuario: {nombre}\n┝ Alias: {alias}\n┕ ID: {id}\n\n🛡️ Expulsado por: {motivo}',
  telegramBridgeEnabled: false, telegramGroupJid: '',
  autoReplyEnabled: false, autoReplyGroups: false, autoReplyCooldownMin: 360,
  autoReplyGroupHint: '👋 ¡Aquí ando! ¿En qué te ayudo?',
  autoReplyWelcome: '👋 ¡Hola! Gracias por escribir. En un momento te atendemos. Cuéntanos en qué podemos ayudarte.',
  autoReplyMedia: '📎 ¡Gracias por tu {tipo}! Para atenderte mejor, ¿me lo escribes en un mensajito? Así te respondo volando 🙌',
  autoReplyRules: [],
  autoReplyFallback: '',
  knowledgeFile: '', useGeneralKnowledge: 'auto', aiPrompt: '', profile: null,
  notifyNumber: '', handoffEnabled: true, handoffOnReply: true, handoffHours: 3, handoffWaitMin: 15,
  handoffBackMessage: '🙏 Perdón por la espera, por ahora no han podido contestarte. Tu mensaje ya les quedó. Mientras tanto, ¿te ayudo con algo más?',
  handoffMessage: '🙌 Claro, te paso con una persona. En un momento te contestan por aquí.',
  audioEnabled: true, audioPerDay: 30,
  bookingEnabled: false, bookingMode: 'ambos', schedules: [], weeklyEnabled: true,
  tgBridgeEnabled: false,
  tgBot: '',
  tgCommand: '{texto}',
  tgDoneText: '', tgWaitWords: '',
  ownerWelcome: '🤖 ¡Hola! Soy tu bot asistente 🙌\n\nEstoy entrenado con la información que cargamos para este número. Le respondo a tus clientes al instante, 24/7: dudas, servicios, precios, citas y más.\n\nPuedes probarme haciéndome preguntas como si fueras un cliente, por ejemplo:\n• "¿Qué servicios tienen?"\n• "¿Cuánto cuesta?"\n• "Quiero una cita"\n\nSi quieres que aprenda algo nuevo o cambie una respuesta, avísale a quien configura el bot. ¡Aquí ando para ayudarte! 💪',
  respectEnabled: true,
  respectMessage: '🙅 Disculpa, no puedo seguir una conversación vulgar. Te pido respeto para poder ayudarte 🙏 Si quieres que te siga atendiendo, hablemos con cordialidad.',
  respectCooldownMin: 10,
  rudeWords: [],
  defaultCountryCode: '52', broadcastMessage: 'Hola {nombre} 👋',
  broadcastDailyLimit: 30, broadcastMinDelaySec: 60, broadcastMaxDelaySec: 120
};
function readJson(file, fallback) {
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; }
  catch (e) { console.error('[Multi Bot] Archivo dañado, se usan valores por defecto: ' + file); return fallback; }
}
// Guarda en un archivo aparte y lo cambia de golpe: si el servidor se apaga a la mitad, queda el anterior completo.
function writeJson(file, value, indent) {
  const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(value, null, indent)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
// La configuración trae dueño, renta y respuestas: si está dañada se usa la última copia buena y, si no hay,
// el número no se carga (sus archivos se conservan). Nunca arranca con valores de fábrica.
function readConfig(file) {
  const parse = f => { const v = JSON.parse(fs.readFileSync(f, 'utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('formato inválido'); return v; };
  const bak = file + '.bak';
  if (!fs.existsSync(file) && !fs.existsSync(bak)) return {};
  let v;
  try { v = parse(file); }
  catch (e) {
    console.error('[Multi Bot] Configuración dañada (' + e.message + '): ' + file);
    try { v = parse(bak); } catch { throw new Error('configuración dañada y sin copia buena'); }
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.danado');
    writeJson(file, v, 2);
    console.error('[Multi Bot] Se recuperó con la última copia buena: ' + bak);
    return v;
  }
  try { writeJson(bak, v, 2); } catch (e) { console.error('[Multi Bot] No se pudo guardar la copia de la configuración: ' + e.message); }
  return v;
}
const MAX_RULES = 500, MAX_PENDING = 100;
const SCHEDULE_GAP_MS = 3000;
const MAX_AUDIO_SECONDS = 180;
const LATE_MAX_MS = 12 * 3600000, LATE_WAIT_MS = 8000, LATE_GAP_MS = 5000;   // atrasados: hasta 12 horas
const GATHER_MS = 2500;   // espera para juntar mensajes seguidos del mismo cliente
// audio:/video: solo mandan archivos multimedia del repo, nunca otro archivo (código, usuarios, claves).
const AUDIO_TYPES = { '.ogg': 'audio/ogg; codecs=opus', '.opus': 'audio/ogg; codecs=opus', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };
const VIDEO_TYPES = { '.mp4': 'video/mp4' };
function findMedia(name, folder, types) {
  const base = path.basename(String(name || '').trim());
  const mimetype = types[path.extname(base).toLowerCase()];
  if (!mimetype) return null;
  for (const d of [path.join(__dirname, folder), __dirname]) {
    const file = path.join(d, base);
    if (fs.existsSync(file)) return { file, mimetype };
  }
  return null;
}
// Hora de Cancún (UTC-5 todo el año): { day: 'AAAA-MM-DD', time: 'HH:MM', dow: 0-6, min: minutos del día }
const localNow = (ms = Date.now()) => { const d = new Date(ms - 5 * 3600000), iso = d.toISOString(); return { day: iso.slice(0, 10), time: iso.slice(11, 16), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// Pide hablar con alguien. "una cita para una persona" no cuenta: tiene que pedir que lo comuniquen o lo atiendan.
const WHO = '(?:persona|humano|alguien|asesor\\w*|agente|encargad\\w|duen\\w|gerente|ejecutiv\\w)';
const HUMAN_RE = new RegExp(
  '\\b(?:hablar|hablo|hable|comunicar\\w*|comunica\\w*|comuniqu\\w*|contactar\\w*|pasame|paseme|pasas|pasenme|pasar con|me (?:puede|pueden|puedes|podria|podrian|podrias) pasar|me atienda\\w*|me atiende\\w*|me (?:puede|pueden|puedes|podria) atender|que me atienda\\w*)\\b(?:(?!\\bpara\\b).)*?\\b' + WHO + '\\b' +
  '|\\b(?:quiero|quisiera|necesito|ocupo) (?:que |a |al |con )?(?:un |una |el |la |algun |alguna )?' + WHO + '(?= (?:real|de verdad|que me (?:atienda|ayude|conteste)|me (?:atienda|ayude|conteste)|por favor|porfa|ya)\\b|$)' +
  '|^(?:asesor\\w?|humano|agente|persona|persona real)$');
const IMG = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_PRODUCTS = 60;
const newId = () => require('crypto').randomBytes(5).toString('hex');
const GREETING_RE = /^(hola|ola|holi|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hey|que onda|gracias|muchas gracias|ok|okey|va|si|no|adios|bye|saludos)\b[\s!.?¡¿]*$/;
function cleanRule(match, reply) {
  const m = String(match || '').replace(/[\r\n=]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  const r = String(reply || '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
  if (!m) return { error: 'Escribe al menos una palabra o frase.' };
  if (!r) return { error: 'Escribe la respuesta.' };
  return { match: m, reply: r };
}
// Baja de los envíos a contactos: el cliente escribe BAJA (o ALTA para volver).
const OPTOUT_RE = /^(baja|stop|dar(me)? de baja|dame de baja|quiero darme de baja|no quiero (recibir )?mas mensajes|ya no (quiero|deseo) (recibir )?(mas )?mensajes)$/;
const OPTOUT_NOTE = 'Si ya no quieres recibir mensajes, responde BAJA.';
// Teléfonos por sus últimos 10 dígitos (52 y 521 son el mismo); los ID internos @lid van aparte.
const contactKey = id => {
  const n = digits(String(id || '').split('@')[0].split(':')[0]);
  return !n ? '' : /@lid$/.test(String(id)) ? 'lid:' + n : n.slice(-10);
};
const emptyBroadcast = () => ({ status: 'idle', message: '', media: null, queue: [], sent: 0, notOnWhatsApp: 0, failed: 0, optedOut: 0, total: 0, day: '', sentToday: 0, lastError: '' });

class Session {
  constructor(dir, id) {
    this.id = id;
    this.dir = dir;
    this.authDir = path.join(dir, 'auth');
    this.cfgFile = path.join(dir, 'config.json');
    this.bcFile = path.join(dir, 'broadcast.json');
    this.msgFile = path.join(dir, 'mensajes.json');
    const saved = readConfig(this.cfgFile);
    this.config = { ...DEFAULTS, ...saved };
    // Antes la moderación y el aviso repetido venían encendidos. Quien ya tiene grupos se queda como estaba.
    if (saved.modEnabled === undefined) {
      this.config.modEnabled = this.config.groupJids.length > 0;
      if (!this.config.modEnabled && this.config.scheduledMessage === OLD_NOTICE) this.config.scheduledMessage = '';
    }
    // Números de clientes que nacieron con valores del dueño del panel: se limpian una sola vez.
    if (this.config.owner && !this.config.clientDefaults) {
      this.config.clientDefaults = true;
      if (/algo de ciberseguridad/.test(this.config.autoReplyGroupHint || '')) this.config.autoReplyGroupHint = DEFAULTS.autoReplyGroupHint;
    }
    this.broadcast = { ...emptyBroadcast(), ...readJson(this.bcFile, {}) };
    this.msgLog = (() => { const v = readJson(this.msgFile, []); return Array.isArray(v) ? v : []; })();
    this.sock = null; this.connection = 'Desconectado'; this.qr = ''; this.pairingCode = '';
    this.registered = false; this.lastError = ''; this.needsRelink = false;
    this.paired = false; this.pairing = false; this.pairError = ''; this.pairUntil = 0; this.savingCreds = Promise.resolve();
    this.connecting = false; this.retryTimer = null; this.retries = 0; this.stopped = false;
    this.groupList = readJson(path.join(dir, 'grupos.json'), []); if (!Array.isArray(this.groupList)) this.groupList = []; this.recent = new Map(); this.warnings = new Map(); this.logs = [];
    this.greeted = new Map(); this.lastAuto = new Map(); this.rudeWarned = new Map(); this.topics = new Map();
    this.inbox = new Map(); this.chats = new Map();
    this.late = []; this.lateTimer = null; this.lateRunning = false;
    this.lastSent = Date.now(); this.sendingAvisos = false; this.bcRunning = false;
    const list = name => { const v = readJson(path.join(dir, name), []); return Array.isArray(v) ? v : []; };
    this.pausedChats = new Map(list('pausas.json').filter(x => x && x.until > Date.now()).map(x => [x.key, x]));
    this.bookings = list('citas.json'); this.catalog = list('catalogo.json');
    this.stats = readJson(path.join(dir, 'estadisticas.json'), {}) || {};
    this.flows = new Map(); this.sentIds = new Set();
    this.pendFile = path.join(dir, 'pendientes.json');
    this.pending = (() => { const v = readJson(this.pendFile, []); return Array.isArray(v) ? v : []; })();
    this.bajaFile = path.join(dir, 'bajas.json');
    this.optOuts = new Set((() => { const v = readJson(this.bajaFile, []); return Array.isArray(v) ? v : []; })());
    // Cada respuesta propia lleva un id para poder editarla o borrarla desde el panel.
    let fixed = false;
    this.config.autoReplyRules = (Array.isArray(this.config.autoReplyRules) ? this.config.autoReplyRules : []).filter(r => r && r.match && r.reply);
    for (const r of this.config.autoReplyRules) if (!r.id) { r.id = newId(); fixed = true; }
    this.config.schedules = Array.isArray(this.config.schedules) ? [...this.config.schedules] : [];   // copia propia, no la de DEFAULTS
    if (fixed) this.save();
  }

  // ---- conocimiento propio (respuestas por palabra clave) editable desde el panel ----
  addRule(match, reply) {
    const r = cleanRule(match, reply);
    if (r.error) return r;
    if (this.config.autoReplyRules.length >= MAX_RULES) return { error: `Máximo ${MAX_RULES} respuestas por número.` };
    const rule = { id: newId(), ...r };
    this.config.autoReplyRules.push(rule);
    this.save();
    const learned = this.purgePendingMatched(rule);
    return { ok: true, rule, learned };
  }
  updateRule(id, match, reply) {
    const rule = this.config.autoReplyRules.find(x => x.id === id);
    if (!rule) return { error: 'Esa respuesta ya no existe.' };
    const r = cleanRule(match, reply);
    if (r.error) return r;
    Object.assign(rule, r);
    delete rule.src;                                         // editada a mano: el cuestionario ya no la reemplaza
    this.save();
    return { ok: true, rule, learned: this.purgePendingMatched(rule) };
  }
  deleteRule(id) {
    const before = this.config.autoReplyRules.length;
    this.config.autoReplyRules = this.config.autoReplyRules.filter(x => x.id !== id);
    if (this.config.autoReplyRules.length !== before) this.save();
    return { ok: true };
  }
  // Guarda el cuestionario y rehace SOLO las respuestas que salieron de él; las escritas a mano no se tocan.
  applyProfile(p) {
    const c = this.config, old = c.profile;
    const own = c.autoReplyRules.filter(r => r.src !== 'perfil');
    const made = perfil.rulesFrom(p).map(r => cleanRule(r.match, r.reply)).filter(r => !r.error).slice(0, Math.max(0, MAX_RULES - own.length))
      .map(r => ({ id: newId(), ...r, src: 'perfil' }));
    c.autoReplyRules = [...own, ...made];
    // Bienvenida y "no entendí": solo si siguen como venían o las puso el cuestionario.
    const w = perfil.welcomeFrom(p);
    if (w && [DEFAULTS.autoReplyWelcome, '', old && perfil.welcomeFrom(old)].includes(c.autoReplyWelcome)) c.autoReplyWelcome = w;
    if (['', old && perfil.fallbackFrom(old)].includes(c.autoReplyFallback)) c.autoReplyFallback = perfil.fallbackFrom(p);
    c.profile = p;
    this.save();
    for (const r of made) this.purgePendingMatched(r);
    return made.length;
  }
  // Pegar varias de golpe (una por línea: palabras = respuesta).
  importRules(text) {
    let added = 0, skipped = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
      const i = line.indexOf('=');
      if (i < 0) { if (line.trim()) skipped++; continue; }
      const r = this.addRule(line.slice(0, i), line.slice(i + 1));
      if (r.ok) added++; else skipped++;
    }
    return { added, skipped };
  }
  // ¿Qué contestaría el bot a esta pregunta? (solo conocimiento: propio + general)
  // El contacto que puso en el cuestionario también se le da al cliente.
  get handoffText() { const t = this.config.handoffMessage || DEFAULTS.handoffMessage, who = String(this.config.profile?.contacto || '').trim(); return who && !t.includes(who) ? t + '\n👤 Te atiende: ' + who : t; }
  testQuestion(text) {
    const own = this.config.autoReplyRules || [];
    if (this.config.handoffEnabled && HUMAN_RE.test(norm(text).replace(/[^a-z0-9 ]+/g, ' ').trim())) return { match: 'hablar con una persona', reply: this.handoffText, source: 'persona' };
    const rule = findRule(this.allRules(), text, []);
    if (!rule) return null;
    return { match: rule.match, reply: rule.reply, source: own.includes(rule) ? 'propia' : 'general' };
  }

  // ---- preguntas que el bot no supo contestar con el conocimiento ----
  savePending() { if (this.deleted) return; try { writeJson(this.pendFile, this.pending); } catch (e) { console.error(`[${this.id}] No se pudo guardar pendientes: ${e.message}`); } }
  notePending(who, text) {
    const q = String(text || '').trim().slice(0, 300);
    const words = [...new Set(tokens(q))];
    const key = words.join(' ');
    if (!key || key.length < 4) return;                             // "ok", "si", emojis: no es una pregunta
    if (GREETING_RE.test(norm(q))) return;                          // saludos y gracias: no hace falta enseñar
    this.bump('unknown');
    const now = Date.now();
    // Junta preguntas parecidas ("envío a Mérida" ≈ "hacen envíos a Mérida") y se queda con las palabras en común.
    const shared = p => p.key.split(' ').filter(w => words.some(x => wordMatch(x, w)));
    let found = null, best = 0;
    for (const p of this.pending) {
      const n = shared(p).length, sim = n / Math.max(words.length, p.key.split(' ').length);
      if (sim > best && (p.key === key || (n >= 2 && sim >= 0.6))) { best = sim; found = p; }
    }
    if (found) {
      found.key = shared(found).join(' ') || found.key;
      found.count++; found.at = now;
      if (!found.who.includes(who)) found.who = [...found.who, who].slice(-5);
    } else {
      this.pending.unshift({ id: newId(), key, q, count: 1, at: now, who: [who] });
      if (this.pending.length > MAX_PENDING) {                     // se quedan las más preguntadas y recientes
        this.pending.sort((a, b) => b.count - a.count || b.at - a.at);
        this.pending = this.pending.slice(0, MAX_PENDING);
      }
    }
    this.savePending();
    return found || this.pending.find(p => p.key === key) || null;
  }
  pendingSorted() { return [...this.pending].sort((a, b) => b.count - a.count || b.at - a.at); }
  dismissPending(id) { this.pending = this.pending.filter(p => p.id !== id); this.savePending(); }
  clearPending() { this.pending = []; this.savePending(); }
  // Al enseñar una respuesta, se quitan las pendientes que ya contesta.
  purgePendingMatched(rule) {
    const before = this.pending.length;
    this.pending = this.pending.filter(p => !findRule([rule], p.q, []));
    const n = before - this.pending.length;
    if (n) this.savePending();
    return n;
  }

  // ---- pasar a una persona ----
  saveList(name, value) { if (this.deleted) return; try { writeJson(path.join(this.dir, name), value); } catch (e) { console.error(`[${this.id}] No se pudo guardar ${name}: ${e.message}`); } }
  // Todas las formas en que WhatsApp puede identificar este chat (teléfono e ID interno).
  chatKeys(m) { return [...new Set([m.key.remoteJid, m.key.senderPn, m.key.senderLid, m.key.remoteJidAlt, m.key.recipientPn, m.key.recipientLid].map(contactKey).filter(Boolean))]; }
  isPaused(m) { return this.chatKeys(m).some(k => (this.pausedChats.get(k)?.until || 0) > Date.now()); }
  get handoffWait() { const n = Number(this.config.handoffWaitMin ?? 15); return Number.isFinite(n) ? Math.min(180, Math.max(0, n)) : 15; }
  // back = hora en que el bot regresa si el dueño no ha contestado (0 = ya contestó o no aplica).
  pauseChat(m, why, owner = false) {
    const wait = this.handoffWait;
    const hours = Math.min(72, Math.max(0.25, Number(this.config.handoffHours) || 3)), now = Date.now();
    for (const [k, v] of this.pausedChats) if (v.until <= now) this.pausedChats.delete(k);
    const keys = this.chatKeys(m), who = this.phoneOf(m);
    const before = keys.map(k => this.pausedChats.get(k)).find(Boolean);
    const group = before?.group || newId();
    for (const key of keys) this.pausedChats.set(key, { key, group, until: now + hours * 3600000, why: before?.why || why, who: before?.who || who, jid: m.key.remoteJid, at: before?.at || now, back: owner ? 0 : before ? before.back || 0 : wait ? now + wait * 60000 : 0 });
    this.flows.delete(m.key.remoteJid);
    this.saveList('pausas.json', [...this.pausedChats.values()]);
    if (!before) { this.bump('human'); this.log('Chat ' + who + ' en manos de una persona (' + why + ').'); }
  }
  resumeChat(test) { let n = 0; for (const [k, v] of this.pausedChats) if (test(v)) { this.pausedChats.delete(k); n++; } if (n) { this.saveList('pausas.json', [...this.pausedChats.values()]); this.log('El bot volvió a contestar en un chat.'); } return n; }
  // El cliente pidió una persona y nadie le contestó a tiempo: el bot se disculpa y vuelve a ayudar.
  async tickHandoffs() {
    if (!this.isConnected || !this.rentalOk || !this.config.autoReplyEnabled || this.returning) return;
    this.returning = true;
    try {
      for (const v of this.pausedList().filter(x => x.back && x.back <= Date.now())) {
        const alive = () => [...this.pausedChats.values()].some(x => x.group === v.group && x.back);
        if (!alive()) continue;                                                  // el dueño contestó mientras tanto
        const text = this.config.handoffBackMessage || DEFAULTS.handoffBackMessage;
        try { await this.sock.sendMessage(v.jid, { text }); } catch (e) { this.log('No se pudo avisar que el bot regresó: ' + e.message); continue; }
        if (alive()) { this.resumeChat(x => x.group === v.group); this.log('Nadie le contestó a ' + (v.who || 'un cliente') + ': el bot lo sigue atendiendo.'); }
      }
    } finally { this.returning = false; }
  }
  pausedList() { const seen = new Map(); for (const v of this.pausedChats.values()) if (v.until > Date.now() && !seen.has(v.group)) seen.set(v.group, v); return [...seen.values()].sort((a, b) => b.until - a.until); }
  phoneOf(m) { const pn = [m.key.senderPn, m.key.remoteJidAlt, m.key.recipientPn, m.key.remoteJid].find(j => /@s\.whatsapp\.net$/.test(String(j || ''))); return pn ? digits(pn.split('@')[0].split(':')[0]) : ''; }
  // El dueño contestó desde su celular: el bot se calla en ese chat. Con ".bot" lo regresa.
  async handleOwnReply(m) {
    const jid = m.key.remoteJid;
    if (!this.config.autoReplyEnabled || !m.key.fromMe || !/@(s\.whatsapp\.net|lid)$/.test(jid || '')) return;
    const text = this.getText(m).trim();
    if (!text && !this.mediaKind(m)) return;                                   // reacciones, borrados, etc.
    // Un cliente espera a una persona: cualquier respuesta tuya posterior cuenta, aunque llegue tarde por una reconexión.
    const sentAt = Number(m.messageTimestamp || 0) * 1000, waiting = this.chatKeys(m).map(k => this.pausedChats.get(k)).find(v => v?.back && sentAt >= v.at - 1000);
    if (!waiting && (!this.config.handoffOnReply || Date.now() - sentAt > 10 * 60000)) return; // mensajes viejos que llegan al reconectar
    await sleep(1500);
    if (this.sentIds.has(m.key.id)) return;                                    // lo mandó el propio bot
    const me = [this.config.phone, this.sock?.user?.id, this.sock?.user?.lid].map(contactKey);
    if (this.chatKeys(m).some(k => me.includes(k))) return;                     // su chat consigo mismo
    if (/^\.bot$/i.test(text)) { const keys = this.chatKeys(m); this.resumeChat(v => keys.includes(v.key)); return; }
    this.pauseChat(m, 'contestó el dueño', true);
  }
  // Aviso al dueño de ESTE número (citas, pedidos, clientes que piden una persona).
  get ownerPhone() { const n = digits(this.config.notifyNumber); const p = n.length === 10 ? '52' + n : n; return p && p.slice(-10) !== digits(this.config.phone).slice(-10) ? p : ''; }
  async notifyOwner(text) {
    if (!this.ownerPhone || !this.isConnected) return false;
    try {
      const [r] = await this.sock.onWhatsApp(this.ownerPhone);
      if (!r?.exists) { this.log('El número para avisos no tiene WhatsApp.'); return false; }
      await this.sock.sendMessage(r.jid, { text });
      return true;
    } catch (e) { this.log('No se pudo avisar al dueño: ' + e.message); return false; }
  }

  // ---- estadísticas por día ----
  bump(k) {
    const d = localNow().day;
    (this.stats[d] = this.stats[d] || {})[k] = (this.stats[d][k] || 0) + 1;
    const days = Object.keys(this.stats).sort();
    while (days.length > 60) delete this.stats[days.shift()];
    this.saveList('estadisticas.json', this.stats);
  }
  // Suma de los últimos n días, sin contar hoy si skipToday.
  totals(n, skipToday = false) {
    const t = { answered: 0, audio: 0, ai: 0, unknown: 0, human: 0, bookings: 0 };
    for (let i = skipToday ? 1 : 0; i < n + (skipToday ? 1 : 0); i++) { const d = this.stats[localNow(Date.now() - i * DAY).day]; for (const k in t) t[k] += d?.[k] || 0; }
    return t;
  }
  weeklyText() {
    const t = this.totals(7, true);
    if (!t.answered && !t.unknown && !t.bookings && !t.human) return '';
    const top = this.pendingSorted().slice(0, 3).map(p => `• ${p.q}${p.count > 1 ? ` (${p.count} veces)` : ''}`).join('\n');
    return `📊 *Tu bot esta semana* (${this.label})\n\n💬 Mensajes contestados: ${t.answered}\n📅 Citas y pedidos: ${t.bookings}\n🙋 Pasados a una persona: ${t.human}${top ? `\n\nLe falta aprender:\n${top}\n\nEnséñaselo en el panel → Preguntas sin contestar.` : ''}`;
  }

  // ---- citas y pedidos ----
  // Devuelve { text, after? } si el mensaje pertenece a una cita/pedido o pide una persona; si no, null.
  handleFlow(m, text, flKey) {
    const c = this.config, jid = m.key.remoteJid, phone = this.phoneOf(m), who = phone ? '+' + phone : 'un cliente';
    const toHuman = why => ({
      text: this.handoffText,
      after: () => { this.pauseChat(m, why); return this.notifyOwner(`🙋 ${who} ${why}.\nDijo: “${text.slice(0, 300)}”\n\nContéstale desde tu WhatsApp. ${this.handoffWait ? `Si no contestas en ${this.handoffWait} min, el bot lo sigue atendiendo; si contestas, se calla ${c.handoffHours || 3} h.` : `El bot no responde en ese chat por ${c.handoffHours || 3} h.`}`); }
    });
    if (c.handoffEnabled && HUMAN_RE.test(norm(text).replace(/[^a-z0-9 ]+/g, ' ').trim())) return toHuman('quiere hablar con una persona');
    let f = this.flows.get(flKey);
    if (f && Date.now() - f.at > 30 * 60000) { this.flows.delete(flKey); f = null; }
    if (!c.bookingEnabled) return null;
    if (!f) {
      if (c.handoffEnabled && agenda.wantsChange(text)) return toHuman('quiere cambiar o cancelar su cita o pedido');
      const type = agenda.intent(text, c.bookingMode);
      if (!type) return null;
      if (this.flows.size > 1000) for (const [k, v] of this.flows) if (Date.now() - v.at > 30 * 60000) this.flows.delete(k);
      f = agenda.start(type); this.flows.set(flKey, f);
      return { text: agenda.opening(f) };
    }
    // Una duda a medio pedido: se contesta y se retoma la pregunta.
    if (/[?¿]/.test(text)) { const r = findRule(this.allRules(), text, []); if (r && !/^(audio|video):/i.test(r.reply)) { f.at = Date.now(); return { text: r.reply.split('||')[0].trim() + '\n\n' + agenda.question(f) }; } }
    const r = agenda.advance(f, text);
    if (r.cancelled || r.done) this.flows.delete(flKey);
    if (!r.done) return { text: r.reply };
    const b = { id: newId(), type: f.type, ...f.data, jid, phone, at: Date.now(), status: 'nuevo' };
    return { text: r.reply, after: () => {
      this.bookings.unshift(b); this.bookings = this.bookings.slice(0, 500);
      this.saveList('citas.json', this.bookings); this.bump('bookings');
      this.log((b.type === 'cita' ? 'Cita' : 'Pedido') + ' de ' + (phone || jid.split('@')[0]) + '.');
      return this.notifyOwner(`${b.type === 'cita' ? '📅 Nueva cita' : '🛒 Nuevo pedido'}\n${agenda.summary(b.type, b)}\nCliente: ${who}\n\nConfírmalo en el panel → Citas y pedidos.`);
    } };
  }
  async setBooking(id, status) {
    const b = this.bookings.find(x => x.id === id);
    if (!b || !['confirmado', 'cancelado'].includes(status)) return 'Ya no existe.';
    if (b.status === status) return 'Ya estaba ' + status + '.';
    if (!this.isConnected) return 'El número está desconectado: no se pudo avisar al cliente y no se cambió nada.';
    const what = b.type === 'cita' ? `tu cita (${b.when})` : 'tu pedido';
    try { await this.sock.sendMessage(b.jid, { text: status === 'confirmado' ? `✅ ¡Confirmado! Ya quedó ${what}.` : `Lo sentimos, no podemos atender ${what}. Escríbenos y buscamos otra opción.` }); }
    catch (e) { return 'No se pudo avisar al cliente: ' + e.message; }
    b.status = status; this.saveList('citas.json', this.bookings);
    return 'Listo, ya le avisamos al cliente.';
  }

  // ---- catálogo con fotos ----
  addProduct({ name, price, desc, photo }) {
    const n = String(name || '').replace(/[,|\s]+/g, ' ').trim().slice(0, 60);
    if (n.length < 3) return { error: 'Escribe el nombre del producto (mínimo 3 letras).' };
    if (this.catalog.length >= MAX_PRODUCTS) return { error: `Máximo ${MAX_PRODUCTS} productos.` };
    const p = { id: newId(), name: n, price: String(price || '').trim().slice(0, 40), desc: String(desc || '').trim().slice(0, 500), file: '' };
    const mt = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(String(photo || ''));
    if (photo && !mt) return { error: 'La foto debe ser JPG, PNG o WEBP.' };
    if (mt) {
      const buf = Buffer.from(photo.slice(mt[0].length), 'base64'), hex = buf.subarray(0, 12).toString('hex');
      if (!(hex.startsWith('ffd8ff') || hex.startsWith('89504e47') || (hex.startsWith('52494646') && hex.endsWith('57454250')))) return { error: 'Ese archivo no es una foto.' };
      if (buf.length > 5 * 1024 * 1024) return { error: 'La foto pesa más de 5 MB.' };
      p.file = p.id + '.' + IMG[mt[1]];
      fs.mkdirSync(path.join(this.dir, 'catalogo'), { recursive: true });
      fs.writeFileSync(path.join(this.dir, 'catalogo', p.file), buf);
    }
    this.catalog.push(p); this.saveList('catalogo.json', this.catalog);
    return { ok: true, product: p };
  }
  photoPath(p) { return p?.file ? path.join(this.dir, 'catalogo', path.basename(p.file)) : ''; }
  removeProduct(id) {
    const p = this.catalog.find(x => x.id === id); if (!p) return;
    if (p.file) fs.rmSync(this.photoPath(p), { force: true });
    this.catalog = this.catalog.filter(x => x.id !== id); this.saveList('catalogo.json', this.catalog);
  }
  catalogRules() {
    if (!this.catalog.length) return [];
    const line = p => p.name + (p.price ? ': ' + p.price : '');
    return [...this.catalog.map(p => ({ match: `precio ${p.name}, foto ${p.name}, ${p.name}`, reply: line(p) + (p.desc ? '\n' + p.desc : ''), photo: this.photoPath(p) })),
      { match: 'catalogo, menu, productos, que venden, que ofrecen, fotos, lista de precios', reply: 'Esto es lo que tenemos:\n' + this.catalog.map(p => '• ' + line(p)).join('\n') + (this.catalog.some(p => p.file) ? '\n\nEscribe el nombre de uno y te mando la foto 📸' : '') }];
  }

  // ---- mensajes programados (día y hora de Cancún) ----
  addSchedule({ text, time, kind, date, days }) {
    const t = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
    if (!t) return 'Escribe el mensaje.';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) return 'Elige la hora.';
    const now = localNow(), x = { id: newId(), text: t, time, date: '', days: [], last: '' };
    if (kind === 'fecha') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || Number.isNaN(Date.parse(date))) return 'Elige la fecha.';
      if (date + time <= now.day + now.time) return 'Esa fecha y hora ya pasaron.';
      x.date = date;
    } else {
      x.days = [...new Set([].concat(days || []).map(Number))].filter(d => d >= 0 && d <= 6);
      if (!x.days.length) return 'Elige al menos un día.';
      if (x.days.includes(now.dow) && time <= now.time) x.last = now.day;       // la hora de hoy ya pasó: empieza la próxima vez
    }
    if (this.config.schedules.length >= 30) return 'Máximo 30 mensajes programados.';
    this.config.schedules.push(x); this.save();
    return '';
  }
  removeSchedule(id) { this.config.schedules = this.config.schedules.filter(x => x.id !== id); this.save(); }
  async tickSchedules() {
    const c = this.config;
    if (!c.schedules?.length || this.sendingSchedules) return;
    const now = localNow();
    const ready = this.isConnected && this.rentalOk && c.enabled && c.groupJids.length;
    const due = [];
    for (const x of c.schedules) {
      if (x.last === now.day || !(x.date ? x.date <= now.day : x.days.includes(now.dow))) continue;
      const late = x.date && x.date < now.day ? Infinity : now.min - toMin(x.time);
      if (late < 0) continue;
      if (late <= 30 && ready) { x.last = now.day; due.push(x); }                // margen de 30 min por si se reinició el servidor
      else if (late > 30) { x.last = now.day; x.missed = now.day; this.save(); this.log('⚠️ No se envió el mensaje programado de las ' + x.time + ' (número desconectado, avisos apagados o sin grupos).'); }
    }
    if (!due.length) { if (c.schedules.some(x => x.date && x.date < now.day)) { c.schedules = c.schedules.filter(x => !(x.date && x.date < now.day && Date.parse(now.day) - Date.parse(x.date) > 7 * DAY)); } return; }
    this.save();                                                                // se marca antes de enviar para nunca repetirlo
    this.sendingSchedules = true;
    try {
      for (const x of due) for (const jid of [...c.groupJids]) {
        if (!this.isConnected) { x.missed = now.day; break; }
        try { await this.sock.sendMessage(jid, { text: x.text }); this.log('Mensaje programado enviado a ' + (this.groupList.find(g => g.id === jid)?.subject || jid) + '.'); }
        catch (e) { this.log('No se pudo enviar un mensaje programado: ' + e.message); }
        await sleep(SCHEDULE_GAP_MS + Math.random() * SCHEDULE_GAP_MS);
      }
      for (const x of due) if (x.date && !x.missed) x.sent = true;
      c.schedules = c.schedules.filter(x => !x.sent); this.save();
    } finally { this.sendingSchedules = false; }
  }

  // ---- utilidades ----
  save() { if (this.deleted) return; try { writeJson(this.cfgFile, this.config, 2); } catch (e) { console.error(`[${this.id}] No se pudo guardar config: ${e.message}`); } }
  saveBroadcast() { if (this.deleted) return; try { writeJson(this.bcFile, this.broadcast); } catch (e) { console.error(`[${this.id}] No se pudo guardar envío: ${e.message}`); } }
  log(s) {
    this.logs.unshift(new Date().toLocaleString('es-MX', { timeZone: 'America/Cancun' }) + ' — ' + s);
    this.logs = this.logs.slice(0, 80);
    console.info(`[${this.config.name || this.id}] ${s}`);
  }
  // Registro de mensajes: guarda qué preguntó el cliente y qué contestó el bot (para revisarlo en el panel).
  recordMsg(who, q, a, answered = true) {
    if (this.deleted) return;
    if (answered) this.bump('answered');
    this.msgLog.unshift({ at: Date.now(), who: String(who || ''), q: String(q || '').slice(0, 500), a: String(a || '').slice(0, 1000) });
    if (this.msgLog.length > 200) this.msgLog = this.msgLog.slice(0, 200);
    try { writeJson(this.msgFile, this.msgLog); } catch (e) { console.error(`[${this.id}] No se pudo guardar el registro de mensajes: ${e.message}`); }
  }
  clearMsgLog() { this.msgLog = []; try { writeJson(this.msgFile, []); } catch {} }
  get label() { return this.config.name || this.config.phone || this.id; }
  get expired() { return this.config.expiresAt > 0 && Date.now() > this.config.expiresAt; }
  get rentalOk() { return this.config.active && !this.expired; }
  get daysLeft() { return this.config.expiresAt ? Math.ceil((this.config.expiresAt - Date.now()) / DAY) : null; }
  get isConnected() { return Boolean(this.sock) && this.connection === 'Conectado'; }
  // ¿Ya se vinculó alguna vez? Sin sesión guardada no tiene caso pedir un QR que nadie va a escanear.
  get hasSession() { const c = readJson(path.join(this.authDir, 'creds.json'), null); return Boolean(c?.account); }
  isManagedGroup(jid) { return this.config.groupJids.includes(jid); }
  // ¿Puede usar el conocimiento general (los datos del negocio del admin)?
  // 'si' / 'no' lo decide el admin; en 'auto' solo los números propios, nunca los de un cliente.
  get usesGeneral() {
    const c = this.config;
    if (c.useGeneralKnowledge === 'si') return true;
    if (c.useGeneralKnowledge === 'no') return false;
    const client = norm(c.client).trim();
    return !c.owner && !c.activation && (!client || client === 'yo');
  }
  // Conocimiento de ESTE número: si tiene "knowledgeFile" usa solo esos archivos (aislado).
  knowledge() {
    const f = String(this.config.knowledgeFile || '').trim();
    if (f) return kbForFiles(f.split(','));
    if (!this.usesGeneral) return [];
    const base = this.config.official ? kbForFiles([KB_OFFICIAL]) : kbGeneral();   // el número oficial habla del bot, no de la empresa
    const d = digits(Session.officialPhone()).slice(-10), phone = d.length === 10 ? `+52 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : KB_PHONE;
    return base.map(r => r.reply.includes('{numero_oficial}') ? { ...r, reply: r.reply.split('{numero_oficial}').join(phone) } : r);
  }
  // Protegido si está en "Números protegidos" (por teléfono) o si es administrador del grupo.
  isProtected(groupJid, ...ids) {
    const list = this.config.adminNumbers.map(digits);
    for (const id of ids.filter(Boolean)) {
      if (list.includes(digits(String(id).split('@')[0].split(':')[0]))) return true;
    }
    const g = this.groupList.find(x => x.id === groupJid);
    const p = g?.participants?.find(x => ids.includes(x.id) || ids.includes(x.lid) || ids.includes(x.phoneNumber) || ids.includes(x.jid));
    return Boolean(p && (p.admin === 'admin' || p.admin === 'superadmin'));
  }
  // ¿Es dueño/admin del bot? Solo los números de "Números protegidos / admin" pueden usar comandos de dueño (.ban).
  // Compara por los últimos 10 dígitos para no fallar por el prefijo de México (52 vs 521).
  isAdmin(...ids) {
    const tail = s => digits(s).slice(-10);
    const list = (this.config.adminNumbers || []).map(tail).filter(Boolean);
    for (const id of ids.filter(Boolean)) {
      const n = tail(String(id).split('@')[0].split(':')[0]);
      if (n && list.includes(n)) return true;
    }
    return false;
  }

  // ---- conexión ----
  async connect() {
    if (this.connecting || this.sock || this.stopped) return;
    this.connecting = true;
    clearTimeout(this.retryTimer); this.retryTimer = null;
    this.connection = 'Conectando'; this.needsRelink = false;
    let socket;
    try {
      await this.savingCreds;   // al reiniciar tras vincular, primero terminan de guardarse las credenciales
      let { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      // Un código que no se llegó a usar deja la sesión a medias ("me" sin "account"). Con eso WhatsApp rechaza
      // todo lo que siga, hasta el QR: se empieza de cero. Una sesión ya vinculada siempre tiene "account".
      if (state.creds?.me && !state.creds.account && !this.paired) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        ({ state, saveCreds } = await useMultiFileAuthState(this.authDir));
      }
      if (state.creds?.account) this.paired = true;
      this.registered = this.paired;
      // Con código se da más tiempo por vuelta: si no, WhatsApp cierra a los ~2 min y medio y el código ya no sirve.
      socket = makeWASocket({ ...(this.pairing ? { qrTimeout: 60_000 } : {}), version: await waVersion(), auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false, browser: Browsers.ubuntu('Chrome'), markOnlineOnConnect: false });
      this.sock = socket;
      // Se recuerda qué mensajes manda el bot para distinguirlos de los que escribe el dueño en su celular.
      const send = socket.sendMessage.bind(socket);
      socket.sendMessage = async (...a) => { const r = await send(...a); if (r?.key?.id) { this.sentIds.add(r.key.id); if (this.sentIds.size > 1000) this.sentIds.delete(this.sentIds.values().next().value); } return r; };
      socket.ev.on('creds.update', async () => {
        if (this.sock !== socket) return;
        if (state.creds?.account) this.registered = this.paired = true;
        this.savingCreds = this.savingCreds.then(() => saveCreds()).catch(e => console.error(`[${this.id}] No se guardó la sesión: ${e.message}`));
        await this.savingCreds;
      });
      socket.ev.on('connection.update', async u => {
        if (this.sock !== socket) return;
        if (u.qr) { const img = await QRCode.toDataURL(u.qr); if (this.sock !== socket) return; this.qr = img; this.connection = 'Escanea el QR'; }
        if (u.connection === 'open') {
          this.connection = 'Conectado'; this.qr = ''; this.pairingCode = ''; this.retries = 0; this.lastError = '';
          this.registered = this.paired = true; this.pairing = false; this.pairError = ''; this.pairUntil = 0;
          const me = digits(String(socket.user?.id || '').split(':')[0].split('@')[0]);
          if (me && this.config.phone !== me) { this.config.phone = me; this.save(); }
          if (!this.config.linkedAt) { this.config.linkedAt = Date.now(); this.save(); }
          this.log('WhatsApp conectado.');
          this.refreshGroups(3000);
          this.applyProfileStatus();
          this.runBroadcast();
          if (this.late.length) this.scheduleLate();
        }
        if (u.connection === 'close') {
          const err = u.lastDisconnect?.error;
          const code = Number(err?.output?.statusCode ?? err?.statusCode ?? 0);
          const hadCode = Boolean(this.pairingCode);
          this.sock = null; this.qr = ''; this.pairingCode = ''; this.connection = 'Desconectado';
          this.lastError = `${code || ''} ${err?.message || ''}`.trim();
          if (!this.stopped) this.log(`Conexión cerrada. Código: ${code || '?'} · ${err?.message || 'sin detalle'}`);
          if (this.stopped) return;
          if (!this.paired && (hadCode || this.pairing)) {   // se venció o WhatsApp no aceptó el código: se dice claro y no se insiste
            this.pairing = false; this.pairUntil = 0;
            this.pairError = code === 408 ? 'El código venció sin usarse. Genera otro y escríbelo luego luego.' : 'WhatsApp no aceptó el código. Genera uno nuevo.';
            this.log(this.pairError);
            return;
          }
          if ([401, 403, 440].includes(code)) {
            // Sesión cerrada, número baneado o sesión abierta en otro lado: hay que volver a vincular.
            this.needsRelink = true;
            if (this.broadcast.status === 'running') { this.broadcast.status = 'paused'; this.saveBroadcast(); }
            this.connection = code === 440 ? 'Sesión abierta en otro lado' : 'Sesión cerrada';
            this.log(`WhatsApp cerró la sesión (${code}). Usa “Desvincular y conectar otro número”.`);
          } else if (code === 408 && !this.registered) {
            this.connection = 'QR vencido';
            this.log('El QR venció sin escanearse. Toca “Generar QR” para intentar de nuevo.');
          } else {
            this.scheduleReconnect(code === 515 ? 0 : null);
          }
        }
      });
      socket.ev.on('groups.update', () => this.refreshGroups(5000));
      socket.ev.on('group-participants.update', () => this.refreshGroups(5000));
      socket.ev.on('messages.upsert', async ({ messages, type }) => {
        if (this.sock !== socket) return;
        if (type === 'append') return this.keepLate(messages);   // llegaron mientras el número estaba desconectado
        if (type !== 'notify') return;
        for (const m of messages) {
          if (m.key.fromMe) this.handleOwnReply(m).catch(e => this.log('Error al pausar el chat: ' + e.message));
          await this.handleBan(m).catch(e => this.log('Error en .ban: ' + e.message));
          if (await this.handleOptOut(m).catch(e => { this.log('Error al registrar la baja: ' + e.message); return true; })) continue;
          await this.autoReply(m).catch(e => this.log('Error en respuesta automática: ' + e.message));
          await this.moderate(m).catch(e => this.log('Error de moderación: ' + e.message));
        }
      });
    } catch (e) {
      if (socket && this.sock === socket) this.sock = null;
      this.connection = 'Desconectado'; this.lastError = e.message;
      this.log('Error al iniciar: ' + e.message);
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  scheduleReconnect(delayMs = null) {
    if (this.retryTimer || this.stopped) return;
    const delay = delayMs ?? Math.min(60_000, 5_000 * 2 ** Math.min(this.retries, 4));
    this.retries++;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.connect(); }, delay);
  }

  // Conexión nueva, sin restos de intentos anteriores: cada código o QR empieza limpio y dura completo.
  async freshConnect(pairing) {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    for (let i = 0; i < 40 && this.connecting; i++) await sleep(250);
    const old = this.sock; this.sock = null;
    if (old) try { old.end(undefined); } catch {}
    await this.savingCreds;
    if (this.hasSession) pairing = false;              // nunca borra una sesión ya vinculada
    else fs.rmSync(this.authDir, { recursive: true, force: true });
    Object.assign(this, { stopped: false, retries: 0, qr: '', pairingCode: '', pairUntil: 0, connection: 'Desconectado', pairing });
    this.connect();
  }
  async requestPairingCode(phone) {
    if (this.isConnected) throw new Error('Este número ya está conectado.');
    if (this.needsRelink || this.paired || this.hasSession) throw new Error('Primero toca “Desvincular y conectar otro número”.');
    if (this.pairBusy) throw new Error('Ya se está generando un código. Espera un momento.');
    this.pairBusy = true; this.pairError = ''; this.pairingCode = '';
    try {
      await this.freshConnect(true);
      for (let i = 0; i < 50 && this.connection !== 'Escanea el QR'; i++) await sleep(500);
      if (!this.sock || this.connection !== 'Escanea el QR') throw new Error('WhatsApp no respondió a tiempo. Intenta de nuevo en un momento.');
      const code = String(await this.sock.requestPairingCode(digits(phone))).toUpperCase();
      this.pairingCode = code; this.pairUntil = Date.now() + 3 * 60000;
      return code;
    } catch (e) { this.pairing = false; this.pairError = e.message; throw e; }
    finally { this.pairBusy = false; }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer); this.retryTimer = null;
    const s = this.sock; this.sock = null;
    if (s) try { s.end(undefined); } catch {}
    this.connection = 'Desconectado';
  }

  // Borra la sesión de WhatsApp (para cambiar de número o tras un ban) y muestra un QR nuevo.
  async resetSession() {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    const s = this.sock; this.sock = null;
    if (s) { try { await s.logout(); } catch {} try { s.end(undefined); } catch {} }
    for (let i = 0; i < 20 && this.connecting; i++) await sleep(300);
    fs.rmSync(this.authDir, { recursive: true, force: true });
    Object.assign(this, { connection: 'Desconectado', qr: '', pairingCode: '', registered: false, paired: false, pairing: false, pairError: '', pairUntil: 0, needsRelink: false, lastError: '', groupList: [], retries: 0, stopped: false });
    Object.assign(this.config, { phone: '', linkedAt: 0, downSince: 0, downNotified: 0 }); this.save();
    if (this.broadcast.status === 'running') { this.broadcast.status = 'paused'; this.saveBroadcast(); this.log('El envío a contactos quedó en pausa. Reanúdalo cuando el número esté listo.'); }
    this.log('Sesión borrada. Escanea el QR nuevo o usa el código de vinculación.');
    await sleep(800);
    this.connect();
  }

  // WhatsApp limita cuántas veces se pide la lista: se juntan los avisos, se espera entre consultas y se
  // conserva la última lista buena (también al reiniciar).
  refreshGroups(wait = 0) {
    if (this.groupTimer) return;
    const left = Math.max(wait, (this.groupNext || 0) - Date.now());
    this.groupTimer = setTimeout(async () => {
      this.groupTimer = null;
      if (!this.isConnected) return;
      try {
        this.groupList = Object.values(await this.sock.groupFetchAllParticipating());
        this.groupNext = Date.now() + 60000; this.groupFails = 0;
        this.saveList('grupos.json', this.groupList.map(g => ({ id: g.id, subject: g.subject, participants: g.participants })));
      } catch (e) {
        this.groupFails = (this.groupFails || 0) + 1;
        const min = Math.min(60, 5 * 2 ** (this.groupFails - 1));
        this.groupNext = Date.now() + min * 60000;
        this.log(`WhatsApp no dio la lista de grupos (${e.message}). Se reintenta en ${min} min${this.groupList.length ? '; mientras, se usa la última guardada' : ''}.`);
        this.refreshGroups();
      }
    }, left);
    this.groupTimer.unref?.();
  }

  // Muestra "escribiendo..." (o "grabando audio...") un ratito antes de responder, para que se vea natural.
  async showTyping(jid, text, mode = 'composing') {
    if (!this.sock) return;
    try {
      await this.sock.sendPresenceUpdate(mode, jid);
      const base = mode === 'recording' ? 1500 : 700;
      const ms = Math.min(4500, base + String(text || '').length * 28);
      await sleep(ms);
    } catch {}
  }

  async applyProfileStatus() {
    if (!this.isConnected || !this.config.profileStatus) return;
    try { await this.sock.updateProfileStatus(this.config.profileStatus.slice(0, 139)); this.log('Descripción del perfil actualizada.'); }
    catch (e) { this.log('No se pudo actualizar la descripción: ' + e.message); }
  }

  // ---- moderación ----
  innerMsg(m) {
    let msg = m.message;
    for (let i = 0; i < 5 && msg; i++) {
      const inner = msg.ephemeralMessage || msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.documentWithCaptionMessage || msg.editedMessage;
      if (!inner?.message) break;
      msg = inner.message;
    }
    if (msg?.protocolMessage?.editedMessage) msg = msg.protocolMessage.editedMessage;
    return msg || {};
  }
  mediaKind(m) {
    const msg = this.innerMsg(m);
    if (msg.imageMessage) return 'imagen';
    if (msg.videoMessage) return 'video';
    if (msg.audioMessage) return 'audio';
    if (msg.stickerMessage) return 'sticker';
    if (msg.documentMessage) return 'documento';
    return '';
  }
  getText(m) {
    let msg = m.message;
    for (let i = 0; i < 5 && msg; i++) {
      const inner = msg.ephemeralMessage || msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.documentWithCaptionMessage || msg.editedMessage;
      if (!inner?.message) break;
      msg = inner.message;
    }
    const edited = msg?.protocolMessage?.editedMessage;
    if (edited) msg = edited;
    return msg?.conversation || msg?.extendedTextMessage?.text || msg?.imageMessage?.caption || msg?.videoMessage?.caption || msg?.documentMessage?.caption || '';
  }

  async moderate(m) {
    const c = this.config;
    const jid = m.key.remoteJid;
    if (!this.rentalOk || !c.enabled || !c.modEnabled || !jid?.endsWith('@g.us') || m.key.fromMe || !this.isManagedGroup(jid)) return;
    const sender = m.key.participant || '';
    // WhatsApp a veces identifica al participante con un ID interno (@lid); se revisan también sus alias.
    if (!sender || this.isProtected(jid, sender, m.key.participantPn, m.key.participantAlt, m.key.participantLid)) return;
    const text = this.getText(m).toLowerCase();
    const hasLink = /(https?:\/\/|www\.|chat\.whatsapp\.com\/)/i.test(text);
    const blocked = c.blockedWords.some(w => w && text.includes(w.toLowerCase()));
    const now = Date.now(), key = jid + ':' + sender;
    const arr = (this.recent.get(key) || []).filter(t => now - t < c.windowSeconds * 1000);
    arr.push(now); this.recent.set(key, arr);
    const flood = arr.length > c.maxMessagesPerWindow;
    if (!(blocked || (c.blockLinks && hasLink) || flood)) return;
    const reason = blocked ? 'palabra prohibida' : (c.blockLinks && hasLink) ? 'enlace no autorizado' : 'flood/spam';
    // Si es una edición, se borra el mensaje original.
    const target = m.message?.protocolMessage?.editedMessage && m.message.protocolMessage.key
      ? { ...m.message.protocolMessage.key, participant: sender } : m.key;
    try { await this.sock.sendMessage(jid, { delete: target }); } catch (e) { this.log('No pude borrar mensaje: ' + e.message); }
    const count = (this.warnings.get(key) || 0) + 1; this.warnings.set(key, count);
    try {
      if (count > c.warningsBeforeKick) {
        await this.sock.groupParticipantsUpdate(jid, [sender], 'remove');
        this.warnings.delete(key);
        const num = digits((m.key.participantPn || sender).split('@')[0].split(':')[0]) || sender.split('@')[0];
        const nombre = (m.pushName && m.pushName.trim()) || num || 'Usuario';
        const tpl = c.kickMessage || '⛔ Usuario expulsado por {motivo}.';
        const txt = tpl.replace(/\{nombre\}/gi, nombre).replace(/\{numero\}/gi, num)
          .replace(/\{id\}/gi, num).replace(/\{alias\}/gi, '@' + num).replace(/\{motivo\}/gi, reason);
        this.log(`Expulsado ${num}: ${reason}`);
        await this.sock.sendMessage(jid, { text: txt, mentions: [sender] });
      } else {
        await this.sock.sendMessage(jid, { text: `⚠️ @${sender.split('@')[0]}, mensaje eliminado por ${reason}. Una infracción más puede causar expulsión.`, mentions: [sender] });
        this.log(`Advertencia a ${sender.split('@')[0]}: ${reason}`);
      }
    } catch (e) { this.log('Error de moderación. ¿El bot es administrador del grupo? ' + e.message); }
  }

  // ---- comando de dueño: .ban (expulsa a alguien del grupo; solo admins) ----
  async handleBan(m) {
    const c = this.config;
    const jid = m.key.remoteJid;
    const text = this.getText(m);
    if (!jid || !/^\s*[.!/]ban\b/i.test(text)) return;          // solo mensajes que empiezan con .ban
    if (!this.rentalOk || !jid.endsWith('@g.us') || !this.isManagedGroup(jid)) return; // solo en grupos administrados
    const sender = m.key.participant || '';
    // Solo el dueño/admins (los números de "Números protegidos / admin") pueden usar .ban. A los demás los ignora.
    if (!this.isAdmin(sender, m.key.participantPn, m.key.participantAlt, m.key.participantLid)) return;
    if (!this.isConnected) return;
    // Objetivo: respondiendo a su mensaje, o mencionándolo con @
    const inner = this.innerMsg(m);
    const ctx = inner?.extendedTextMessage?.contextInfo || inner?.contextInfo || {};
    let target = ctx.participant || (ctx.mentionedJid && ctx.mentionedJid[0]) || null;
    if (!target) {
      await this.sock.sendMessage(jid, { text: '⚠️ Para sacar a alguien: responde a su mensaje y escribe *.ban* (o menciónalo: .ban @persona).' }, { quoted: m });
      return;
    }
    // No permitir banear a otro admin/dueño
    if (this.isAdmin(target)) {
      await this.sock.sendMessage(jid, { text: '🛡️ Esa persona es admin del bot, no la puedo sacar.' }, { quoted: m });
      return;
    }
    try {
      await this.sock.groupParticipantsUpdate(jid, [target], 'remove');
      const num = digits(String(target).split('@')[0].split(':')[0]);
      const tpl = c.kickMessage || '⛔ Usuario expulsado por {motivo}.';
      const txt = tpl.replace(/\{nombre\}/gi, num || 'Usuario').replace(/\{numero\}/gi, num)
        .replace(/\{id\}/gi, num).replace(/\{alias\}/gi, '@' + num).replace(/\{motivo\}/gi, 'expulsado por un administrador');
      await this.sock.sendMessage(jid, { text: txt, mentions: [target] });
      this.log('.ban por admin ' + sender.split('@')[0] + ' → sacó a ' + num);
    } catch (e) {
      await this.sock.sendMessage(jid, { text: '❌ No pude sacarla. Revisa que el *bot sea administrador* del grupo.' }, { quoted: m });
      this.log('Error al banear: ' + e.message);
    }
  }

  // ¿El mensaje menciona (@) a este número, o responde a un mensaje del bot?
  mentionsMe(m) {
    const msg = this.innerMsg(m);
    const ctx = msg?.extendedTextMessage?.contextInfo || msg?.imageMessage?.contextInfo
      || msg?.videoMessage?.contextInfo || msg?.contextInfo || {};
    const me = new Set();
    const add = v => { const n = digits(String(v || '').split('@')[0].split(':')[0]); if (n) me.add(n); };
    add(this.config.phone);
    add(this.sock?.user?.id);
    add(this.sock?.user?.lid);
    for (const j of (ctx.mentionedJid || [])) if (me.has(digits(String(j).split('@')[0].split(':')[0]))) return true;
    if (ctx.participant && me.has(digits(String(ctx.participant).split('@')[0].split(':')[0]))) return true;
    return false;
  }

  // ---- respuestas automáticas (atención a clientes en privado) ----
  async autoReply(m) {
    const c = this.config;
    const jid = m.key.remoteJid;
    if (!this.rentalOk || !c.autoReplyEnabled || !jid || m.key.fromMe) return;
    // Mismo mensaje entregado dos veces por WhatsApp (reconexiones): se atiende una sola vez.
    if (m.key.id) {
      this.seenIds = this.seenIds || new Map();
      const sk = jid + ':' + m.key.id;
      if (this.seenIds.has(sk)) return;
      this.seenIds.set(sk, Date.now());
      if (this.seenIds.size > 2000) { const cut = Date.now() - 10 * 60000; for (const [k, t] of this.seenIds) if (t < cut) this.seenIds.delete(k); }
    }
    const isGroup = jid.endsWith('@g.us');
    const isPrivate = /@(s\.whatsapp\.net|lid)$/.test(jid);
    if (isGroup) { if (!c.autoReplyGroups || !this.isManagedGroup(jid) || !this.mentionsMe(m)) return; } // en grupos: activado, grupo marcado y que lo mencionen
    else if (!isPrivate) return;                             // ni estados ni canales
    if (isPrivate && this.isPaused(m)) return;               // lo está atendiendo una persona
    if (isPrivate && Session.isBot(this.chatKeys(m))) {
      if (Date.now() - (this.botNoted || 0) > 10 * 60000) { this.botNoted = Date.now(); this.log('No contesté a ' + (this.phoneOf(m) || 'un número') + ': es otro número de este panel con el bot encendido.'); }
      return;
    } // otro número de este panel: evita que dos bots platiquen sin fin
    let text = this.getText(m).trim();
    if (/^\s*[.!/]ban\b/i.test(text)) return;                // .ban lo atiende su propia función
    let kind = this.mediaKind(m);
    if (!text && !kind) return;                              // sin texto ni archivo: nada que atender
    if (isPrivate && kind === 'audio' && !text && !(c.tgBridgeEnabled && c.tgBot)) {   // nota de voz: se pasa a texto y sigue como mensaje normal
      const said = await this.hearAudio(m);
      if (this.isPaused(m)) return;
      if (said) { text = said; kind = 'voz'; }
    }
    const flKey = isGroup ? jid + ':' + (m.key.participant || '') : jid;
    if (c.tgBridgeEnabled && c.tgBot && text && isPrivate) {  // el puente de Telegram lleva su propio control de consultas
      if (Date.now() - (this.lastAuto.get(flKey) || 0) < 5000) return; // anti-rebote
      return this.answer(m, text, kind, flKey);
    }
    // Los demás mensajes entran a la bandeja del chat: se juntan los que llegan seguidos y no se pierde ninguno.
    let box = this.inbox.get(flKey);
    if (!box) this.inbox.set(flKey, box = { items: [], running: false });
    box.items.push({ m, text, kind });
    if (box.running) return;
    box.running = true;
    this.drainInbox(flKey, box).catch(e => this.log('Error en respuesta automática: ' + e.message));
  }

  // ---- mensajes que llegaron con el número desconectado ----
  keepLate(messages) {
    for (const m of messages) {
      const jid = m.key?.remoteJid;
      if (!jid || !/@(s\.whatsapp\.net|lid)$/.test(jid)) continue;               // solo clientes en privado
      if (m.key.fromMe) this.handleOwnReply(m).catch(e => this.log('Error al pausar el chat: ' + e.message));
      if (Date.now() - Number(m.messageTimestamp || 0) * 1000 < LATE_MAX_MS) this.late.push(m);
    }
    if (this.late.length > 1000) this.late = this.late.slice(-1000);
    if (this.late.length) this.scheduleLate();
  }
  scheduleLate() {
    clearTimeout(this.lateTimer);
    this.lateTimer = setTimeout(() => this.answerLate().catch(e => this.log('Error con los mensajes atrasados: ' + e.message)), LATE_WAIT_MS);   // espera a que acaben de llegar
    this.lateTimer.unref?.();
  }
  async answerLate() {
    if (this.lateRunning) return this.scheduleLate();
    if (!this.isConnected) return;                                               // se retoma al reconectar
    this.lateRunning = true;
    try {
      const all = this.late.splice(0), at = m => Number(m.messageTimestamp || 0) * 1000, chats = new Map();
      const mine = all.filter(m => m.key.fromMe && !this.sentIds.has(m.key.id));
      for (const m of all) {
        if (m.key.fromMe) continue;
        if (await this.handleOptOut(m).catch(e => { this.log('Error al registrar la baja: ' + e.message); return true; })) continue;
        const keys = this.chatKeys(m), who = m.key.remoteJid.split('@')[0], phone = this.phoneOf(m);
        if (at(m) < (this.config.linkedAt || 0)) continue;                        // de antes de vincular el bot
        if (mine.some(x => at(x) >= at(m) && this.chatKeys(x).some(k => keys.includes(k)))) continue;   // ya le contestó el dueño
        if (this.msgLog.some(x => [who, phone].includes(x.who) && x.at >= at(m))) continue;             // ya le contestó el bot
        if (!chats.has(m.key.remoteJid)) chats.set(m.key.remoteJid, []);
        chats.get(m.key.remoteJid).push(m);
      }
      const list = [...chats.values()];
      if (list.length) this.log(`Llegaron mensajes de ${list.length} cliente(s) mientras no había conexión. Se contestan poco a poco.`);
      for (const [i, items] of list.entries()) {
        if (!this.isConnected) { this.late.unshift(...list.slice(i).flat()); return; }
        for (const m of items) await this.autoReply(m).catch(e => this.log('Error en respuesta automática: ' + e.message));
        if (i < list.length - 1) await sleep(LATE_GAP_MS + Math.random() * LATE_GAP_MS);   // sin ráfagas: WhatsApp las toma como spam
      }
    } finally { this.lateRunning = false; }
  }

  // Nota de voz → texto. Devuelve null si está apagado, no hay IA, es muy larga, se acabó el límite del día o no se entendió.
  async hearAudio(m) {
    const c = this.config, a = this.innerMsg(m).audioMessage, who = m.key.remoteJid.split('@')[0];
    if (!c.audioEnabled || !ia.ready() || !a) return null;
    const limit = Math.max(0, Number(c.audioPerDay) || 0);
    if ((this.stats[localNow().day]?.audio || 0) >= limit) { this.log('Nota de voz sin escuchar de ' + who + ': se llegó al límite del día (' + limit + ').'); return null; }
    if (Number(a.seconds || 0) > MAX_AUDIO_SECONDS) { this.log('Nota de voz sin escuchar de ' + who + ': dura más de ' + MAX_AUDIO_SECONDS / 60 + ' minutos.'); return null; }
    this.bump('audio');                                        // se cuenta antes para que varias a la vez no pasen el límite
    try {
      const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: this.sock?.updateMediaMessage });
      const text = await ia.transcribe(buf, a.mimetype);
      this.log(text ? 'Nota de voz de ' + who + ' pasada a texto.' : 'No se entendió la nota de voz de ' + who + '.');
      return text;
    } catch (e) { this.log('No se pudo escuchar la nota de voz de ' + who + ': ' + e.message); return null; }
  }

  // Espera un momento por si el cliente sigue escribiendo y contesta todo lo que se juntó, un chat a la vez.
  async drainInbox(flKey, box) {
    try {
      while (box.items.length) {
        await sleep(GATHER_MS);
        const items = box.items.splice(0), texts = items.filter(x => x.text);
        const inFlow = this.flows.has(flKey) && texts.length;   // a media cita/pedido todo es una sola respuesta
        for (const u of inFlow ? [{ ...texts[texts.length - 1], text: texts.map(x => x.text).join('\n') }] : this.groupMessages(items)) {
          try { await this.answer(u.m, u.text, u.kind, flKey); }
          catch (e) { this.log('Error en respuesta automática: ' + e.message); }
        }
      }
    } finally { box.running = false; this.inbox.delete(flKey); }
  }
  // "hola" + "¿cuánto cuesta?" → una respuesta. "horario?" + "ubicación?" → una respuesta para cada una.
  groupMessages(items) {
    let texts = items.filter(x => x.text);
    if (!texts.length) return items.slice(-1);                // solo fotos o audios: un aviso basta
    const real = texts.filter(x => !GREETING_RE.test(norm(x.text)));
    texts = real.length ? real : texts.slice(-1);
    const join = list => ({ m: list[list.length - 1].m, kind: list.some(x => x.kind === 'voz') ? 'voz' : list[list.length - 1].kind, text: list.map(x => x.text).join('\n') });
    const rules = this.allRules(), byRule = new Map();
    for (const x of texts) {
      const r = findRule(rules, x.text, []);
      if (!byRule.has(r)) byRule.set(r, []);
      byRule.get(r).push(x);
    }
    const matched = [...byRule.keys()].filter(Boolean).length;
    return matched < 2 ? [join(texts)] : [...byRule.values()].map(join);
  }
  // El cerebro compartido es solo para los números propios del dueño, nunca para los de un cliente.
  get usesBrain() { return cerebro.ready() && this.usesGeneral; }
  allRules() { return [...this.catalogRules(), ...(this.config.autoReplyRules || []), ...this.knowledge(), ...(this.usesBrain ? cerebro.rules() : [])]; }
  // Manda al cerebro compartido una respuesta que el dueño acaba de aprobar o corregir.
  async shareRule(rule, question = '') {
    if (!this.usesBrain || /^(audio|video):/i.test(rule.reply)) return false;
    const old = rule.bid, q = question || rule.bq || rule.match.split(',')[0].trim();
    const id = await cerebro.learn(q, rule.reply.split('||')[0].trim());
    if (!id) { this.log('No se pudo guardar en Absolute IA “' + q.slice(0, 60) + '”. La respuesta sí quedó en el bot.'); return false; }
    rule.bid = id; rule.bq = q; this.save();
    if (old && old !== id) await cerebro.forget(old);
    this.log('Guardado también en Absolute IA: “' + q.slice(0, 60) + '”.');
    return true;
  }

  // Decide y manda la respuesta a un mensaje (o a varios ya juntados).
  async answer(m, text, kind, flKey) {
    const c = this.config;
    const jid = m.key.remoteJid;
    if (!this.rentalOk || !c.autoReplyEnabled) return;
    const isGroup = jid.endsWith('@g.us'), isPrivate = !isGroup;
    if (isPrivate && this.isPaused(m)) return;
    const now = Date.now();
    // 0) regla de respeto: si el mensaje trae groserías, pide un trato cordial (con descanso para no repetir)
    if (c.respectEnabled !== false && text) {
      const lowR = norm(text), words = [...DEFAULT_RUDE, ...(c.rudeWords || [])].map(w => norm(w)).filter(Boolean);
      const rude = words.some(w => matchWhole(lowR, w));
      const rest = rude ? withoutRude(text, words) : '', low = norm(rest).replace(/[^a-z0-9ñ ]+/g, ' ').trim();
      // Muchos clientes hablan con groserías sin insultar: si trae una pregunta, se le contesta.
      if (rude && low && !GREETING_RE.test(low) && (this.flows.has(flKey) || HUMAN_RE.test(low) || ASKS_RE.test(low) || findRule(this.allRules(), rest, []))) text = rest;
      else if (rude) {
        const cd = Math.max(0, Number(c.respectCooldownMin) || 0) * 60000, who = this.phoneOf(m) || jid.split('@')[0];
        const first = now - (this.rudeWarned.get(flKey) || 0) >= cd && this.isConnected, msg = (c.respectMessage || '🙏 Te pido respeto para poder ayudarte.').replace(/\\n/g, '\n');
        if (first) {
          this.rudeWarned.set(flKey, now);
          this.lastAuto.set(flKey, now);
          await this.showTyping(jid, msg);
          await this.sock.sendMessage(jid, { text: msg });
          this.log('Pedí respeto a ' + jid.split('@')[0] + ' (mensaje ofensivo).');
          if (isPrivate) await this.notifyOwner(`⚠️ Un cliente molesto o grosero escribió: ${this.phoneOf(m) ? '+' + who : 'un cliente'}\nDijo: “${text.slice(0, 300)}”\n\nEl bot le pidió respeto. Si quieres, contéstale tú.`);
        }
        this.recordMsg(who, text, first ? msg : '(El bot no contestó: solo traía groserías.)', first);
        return;                                                // no sigue con la respuesta normal
      }
    }
    // 0.5) si quien escribe es el DUEÑO (su número está en "admin"), no le vendas: preséntate y explícale.
    const isOwner = isPrivate && this.isAdmin(jid, m.key.participant, m.key.participantPn);
    if (isOwner && text) {
      const lowO = norm(text);
      const esSaludo = /^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|ola|holi|que onda|menu|info|inicio|empezar|start|probar|prueba|test|quien eres|que sabes|que puedes hacer|ayuda)\b/.test(lowO) || (lowO.length <= 4 && !/^[.!/]/.test(text.trim()));
      if (esSaludo && c.ownerWelcome) {
        if (now - (this.greeted.get(jid) || 0) >= 60000 && this.isConnected) {  // 1 min para no repetir seguido
          this.greeted.set(jid, now); this.lastAuto.set(flKey, now);
          const msg = c.ownerWelcome.replace(/\\n/g, '\n');
          await this.showTyping(jid, msg);
          await this.sock.sendMessage(jid, { text: msg });
          this.log('Presentación de dueño enviada a ' + jid.split('@')[0] + '.');
        }
        return;
      }
      // si no es saludo, sigue el flujo normal para que el dueño pueda probar preguntas
    }
    const flow = isPrivate && text ? this.handleFlow(m, text, flKey) : null;
    if (flow) {
      if (!this.isConnected) return;
      this.lastAuto.set(flKey, now); this.greeted.set(jid, now);
      await this.showTyping(jid, flow.text);
      await this.sock.sendMessage(jid, { text: flow.text });
      this.recordMsg(this.phoneOf(m) || jid.split('@')[0], (kind === 'voz' ? '🎤 ' : '') + text, flow.text);
      this.rememberChat(flKey, text, flow.text);
      if (flow.after) await flow.after();
      return;
    }
    let reply = null, fromTg = false, fromAi = false, photo = '', pend = null;
    // Puente de Telegram: manda el mensaje a un bot de Telegram y usa su respuesta (si está activado).
    if (c.tgBridgeEnabled && c.tgBot && text && isPrivate) {
      this.tgBusy = this.tgBusy || new Set();
      this.tgBusyAt = this.tgBusyAt || new Map();
      if (this.tgBusy.has(jid)) {
        // Este cliente ya tiene una consulta en curso: no se lanza otra (evita duplicados y mezclas).
        if (now - (this.tgBusyAt.get(jid) || 0) > 20000 && this.isConnected) {
          this.tgBusyAt.set(jid, now);
          await this.sock.sendMessage(jid, { text: '⏳ Sigo procesando tu consulta anterior. En cuanto termine te la envío.' });
        }
        this.log('Consulta ignorada de ' + jid.split('@')[0] + ': ya tiene otra en proceso.');
        return;
      }
      this.tgBusy.add(jid);
      try {
        try { await this.sock.sendPresenceUpdate('composing', jid); } catch {}
        const cmd = String(c.tgCommand || '{texto}').replace(/\{texto\}/gi, () => text);
        const who0 = jid.split('@')[0];
        this.log('Consulta enviada a Telegram (' + c.tgBot + ') por ' + who0 + '.');
        const r = await tgUser.relay(c.tgBot, cmd, {
          doneText: c.tgDoneText,
          waitWords: String(c.tgWaitWords || '').split(',').map(x => x.trim()).filter(Boolean),
          onLate: async late => {     // respuesta que llegó pasado el tiempo: va al MISMO chat de origen
            if (!this.isConnected) { this.log('⚠️ Respuesta tardía de Telegram para ' + who0 + ' descartada: WhatsApp desconectado.'); return; }
            await this.sock.sendMessage(jid, { text: '⏱️ Respuesta a tu consulta anterior:\n\n' + late });
            this.log('Respuesta tardía de Telegram enviada a ' + who0 + '.');
          },
          onGiveUp: why => this.log('Telegram: no llegó el resultado para ' + who0 + '. ' + why)
        });
        this.lastAuto.set(flKey, now);
        if (r.status === 'ok') { reply = r.text; fromTg = true; this.log('Respuesta de Telegram recibida para ' + who0 + '.'); }
        else if (r.status === 'pending') {
          this.log('Telegram tarda para ' + who0 + ': se sigue esperando.');
          if (this.isConnected) await this.sock.sendMessage(jid, { text: '⏳ Tu consulta sigue en proceso. Te envío el resultado en cuanto esté listo.' });
          return;
        } else if (r.status === 'failed') {
          this.log('Telegram falló para ' + who0 + ': ' + (tgUser.lastError() || 'sin detalle'));
          return;
        } else {
          this.log('Puente Telegram no disponible: ' + (tgUser.lastError() || 'sin detalle') + ' (se usa la respuesta normal).');
        }
      } finally { this.tgBusy.delete(jid); }
    }
    if (!reply && text) {                                    // 1) palabra clave (exacta, sinónimos, errores de escritura y tema de la plática)
      this.topics = this.topics || new Map();
      const tp = this.topics.get(flKey);
      const ctx = tp && Date.now() - tp.at < 10 * 60000 ? tp.words : [];
      const rule = findRule(this.allRules(), text, ctx);
      if (rule) {
        reply = rule.reply; photo = rule.photo || '';
        const tw = topicWordsOf(rule);
        if (tw.length) this.topics.set(flKey, { words: tw, at: Date.now() });
        if (this.topics.size > 2000) { const cut = Date.now() - 10 * 60000; for (const [k, v] of this.topics) if (v.at < cut) this.topics.delete(k); }
      } else {
        // El conocimiento no tuvo respuesta: se guarda para enseñarla desde el panel.
        try { pend = this.notePending((m.key.participant || jid).split('@')[0], text); } catch (e) { console.error(`[${this.id}] Pendientes: ${e.message}`); }
      }
    }
    if (!reply && isPrivate && kind && !text) reply = c.autoReplyMedia || null;  // 2) foto/audio: solo en privado
    if (!reply && isPrivate && text && !GREETING_RE.test(norm(text))) {  // 3) IA: pregunta que no está en el conocimiento (aunque sea la primera)
      const ai = await askAI(text, { context: this.aiContext(text), history: this.chatHistory(flKey) });
      if (ai) { reply = ai; fromAi = true; this.bump('ai'); this.greeted.set(jid, now); this.log('🤖 Respuesta de IA para ' + jid.split('@')[0] + '.'); }
      else if (this.usesBrain) {                             // Groq no contestó: se le pregunta a Absolute IA
        const b = await cerebro.ask(text, { context: ia_RULE + '\n\n' + this.aiContext(text), history: this.chatHistory(flKey) });
        if (b) { reply = b.text; fromAi = true; this.bump('ai'); this.greeted.set(jid, now); this.log('🧠 Respuesta de Absolute IA para ' + jid.split('@')[0] + '.'); }
      }
      if (fromAi && pend) { pend.sug = reply.slice(0, 2000); this.savePending(); }   // propuesta para que el dueño la apruebe
    }
    if (!reply && isPrivate) {                               // 4) bienvenida: solo en privado (con descanso)
      const cd = Math.max(0, Number(c.autoReplyCooldownMin) || 0) * 60000;
      if (now - (this.greeted.get(jid) || 0) >= cd) { reply = (isOwner && c.ownerWelcome) ? c.ownerWelcome : c.autoReplyWelcome; this.greeted.set(jid, now); }
    }
    if (!reply && isPrivate && text && c.autoReplyFallback) reply = c.autoReplyFallback;  // no entendió: ofrece opciones
    if (!reply && isGroup) {                                 // lo mencionaron pero sin palabra clave
      if (!/\?|\¿/.test(text)) return;                        // si no es una pregunta (un "no", "ok"...), no responde
      reply = c.autoReplyGroupHint || '👋 ¿En qué te ayudo?';  // si es pregunta, un mensaje corto
    }
    if (fromTg && reply && !this.isConnected) { this.log('⚠️ Respuesta de Telegram descartada: WhatsApp está desconectado.'); return; }
    if (!reply || !this.isConnected) return;
    if (isPrivate && this.isPaused(m)) return;               // el dueño contestó mientras se preparaba la respuesta
    const literal = fromTg || fromAi;                        // texto de fuera: se manda tal cual, sin comandos audio:/video:
    // variantes: si la respuesta trae "||", elige una al azar para sonar más natural
    if (!literal && reply.includes('||')) {
      const opts = reply.split('||').map(x => x.trim()).filter(Boolean);
      if (opts.length) reply = opts[Math.floor(Math.random() * opts.length)];
    }
    const said = (kind === 'voz' ? '🎤 ' : '') + text;
    const tipo = kind === 'voz' ? 'audio' : kind === 'imagen' ? 'foto' : (kind || 'mensaje');
    if (!literal) reply = reply.replace(/\{tipo\}/gi, tipo).replace(/\\n/g, '\n');  // \n en el texto = salto de línea real
    this.lastAuto.set(flKey, now);
    const who = jid.split('@')[0];
    const am = literal ? null : /^audio:/i.exec(reply);                       // respuesta tipo audio:nombre.ogg
    if (am) {
      const name = path.basename(reply.slice(am[0].length).trim());
      const media = findMedia(name, 'audios', AUDIO_TYPES);
      if (!media) { this.log('Audio no encontrado o formato no permitido: ' + name + ' (sube al repo un .ogg, .opus, .mp3 o .m4a).'); return; }
      await this.showTyping(jid, name, 'recording');          // muestra "grabando audio..."
      await this.sock.sendMessage(jid, { audio: fs.readFileSync(media.file), mimetype: media.mimetype, ptt: true });
      this.log('Audio (' + name + ') enviado a ' + who + '.');
      this.recordMsg(who, said || ('[' + tipo + ']'), reply);
      return;
    }
    const vm = literal ? null : /^video:/i.exec(reply);                       // respuesta tipo video:nombre.mp4  (o  video:nombre.mp4 | texto)
    if (vm) {
      const rest = reply.slice(vm[0].length).trim();
      const [fileRaw, ...capParts] = rest.split('|');
      const name = path.basename(fileRaw.trim());
      const caption = capParts.join('|').trim();
      const media = findMedia(name, 'videos', VIDEO_TYPES);
      if (!media) { this.log('Video no encontrado o formato no permitido: ' + name + ' (sube al repo un .mp4).'); return; }
      await this.showTyping(jid, caption || 'video', 'recording');  // muestra "grabando video..."
      await this.sock.sendMessage(jid, { video: fs.readFileSync(media.file), mimetype: media.mimetype, caption: caption || undefined });
      this.log('Video (' + name + ') enviado a ' + who + '.');
      this.recordMsg(who, said || ('[' + tipo + ']'), reply);
      return;
    }
    await this.showTyping(jid, reply);                        // muestra "escribiendo..." antes del texto
    if (photo && fs.existsSync(photo)) await this.sock.sendMessage(jid, { image: fs.readFileSync(photo), caption: String(reply) });
    else await this.sock.sendMessage(jid, { text: String(reply) });
    this.log('Respuesta automática enviada a ' + who + '.');
    this.recordMsg(who, said || ('[' + tipo + ']'), reply);
    if (isPrivate && text && !fromTg) this.rememberChat(flKey, text, reply);
  }

  // Memoria corta de la plática para la IA: últimos 4 intercambios de los últimos 30 minutos.
  rememberChat(key, q, a) {
    const t = Date.now();
    this.chats.set(key, { at: t, turns: [...this.chatHistory(key), { role: 'user', content: q.slice(0, 500) }, { role: 'assistant', content: String(a).slice(0, 500) }].slice(-8) });
    if (this.chats.size > 1000) for (const [k, v] of this.chats) if (t - v.at > 30 * 60000) this.chats.delete(k);
  }
  chatHistory(key) { const h = this.chats.get(key); return h && Date.now() - h.at < 30 * 60000 ? h.turns : []; }
  // Datos del negocio de ESTE número para que la IA conteste con ellos.
  // De la cultura general solo van las pocas que tocan el tema: mandarla toda gasta el cupo de la IA en cada mensaje.
  aiContext(text = '') {
    const lines = [], words = tokens(text).filter(w => w.length >= 4 && !FILLER.has(w));
    const related = this.usesBrain && words.length ? cerebro.rules()
      .map(r => ({ r, n: words.filter(w => tokens(r.match).some(t => wordMatch(w, t))).length })).filter(x => x.n)
      .sort((a, b) => b.n - a.n).slice(0, 8).map(x => x.r) : [];
    let size = 0;
    for (const r of [...this.allRules().filter(x => !x.general), ...related]) {
      if (/^(audio|video):/i.test(r.reply)) continue;
      const l = '- ' + r.match + ': ' + r.reply.split('||')[0].trim();
      if ((size += l.length) > 8000) break;
      lines.push(l);
    }
    const lessons = this.usesBrain && cerebro.lessons().length ? 'Lo que el dueño enseñó:\n' + cerebro.lessons().map(x => '- ' + x).join('\n').slice(0, 3000) : '';
    const official = this.config.official ? KB_OFFICIAL_AI : '';
    return [official, perfil.aiText(this.config.profile), lessons, String(this.config.aiPrompt || '').trim(), lines.length ? 'Respuestas oficiales del negocio:\n' + lines.join('\n') : ''].filter(Boolean).join('\n\n');
  }

  // ---- puente de Telegram ----
  async forwardTelegram(text) {
    if (!this.isConnected || !this.rentalOk) return;
    const jid = this.config.telegramGroupJid;
    if (!jid || !jid.endsWith('@g.us')) return;
    await this.sock.sendMessage(jid, { text: String(text) });
    this.log('Mensaje de Telegram reenviado al grupo.');
  }

  // ---- avisos programados (lo llama un reloj global cada minuto) ----
  async tickAvisos() {
    const c = this.config;
    if (this.sendingAvisos || !this.isConnected || !this.rentalOk || !c.enabled || !c.groupJids.length || !c.scheduledMessage) return;
    if (Date.now() - this.lastSent < c.intervalMinutes * 60 * 1000) return;
    this.lastSent = Date.now(); this.sendingAvisos = true;
    try {
      for (const [i, jid] of [...c.groupJids].entries()) {
        if (i > 0) await sleep(3000 + Math.random() * 4000);
        if (!this.isConnected) break;
        const name = this.groupList.find(g => g.id === jid)?.subject || jid;
        try { await this.sock.sendMessage(jid, { text: c.scheduledMessage }); this.log(`Aviso enviado a ${name}.`); }
        catch (e) { this.log(`Error al enviar aviso a ${name}: ${e.message}`); }
      }
    } finally { this.sendingAvisos = false; }
  }

  // ---- mensaje a contactos ----
  isOptedOut(...ids) { return ids.some(id => { const k = contactKey(id); return k && this.optOuts.has(k); }); }
  // Devuelve true si el mensaje era una BAJA/ALTA (funciona aunque las respuestas automáticas estén apagadas).
  async handleOptOut(m) {
    const jid = m.key.remoteJid;
    if (!jid || m.key.fromMe || !/@(s\.whatsapp\.net|lid)$/.test(jid)) return false;
    const t = norm(this.getText(m)).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const out = OPTOUT_RE.test(t);
    const keys = [jid, m.key.senderPn, m.key.senderLid, m.key.remoteJidAlt, m.key.participantPn, m.key.participantLid].map(contactKey).filter(Boolean);
    if (!out && !(t === 'alta' && keys.some(k => this.optOuts.has(k)))) return false;
    for (const k of keys) out ? this.optOuts.add(k) : this.optOuts.delete(k);
    if (!this.deleted) writeJson(this.bajaFile, [...this.optOuts]);
    this.log((out ? 'Baja' : 'Alta') + ' de envíos: ' + jid.split('@')[0] + '.');
    if (this.isConnected) await this.sock.sendMessage(jid, { text: out ? '✅ Listo, ya no recibirás nuestros envíos. Si cambias de opinión, escribe ALTA.' : '✅ Listo, volverás a recibir nuestros envíos.' });
    return true;
  }
  startBroadcast(text, extra = {}) {
    if (['running', 'paused'].includes(this.broadcast.status)) return { error: 'Ya hay un envío en curso.' };
    const { contacts, invalid } = parseContacts(String(text || ''), this.config.defaultCountryCode);
    const queue = contacts.filter(x => x.number !== this.config.phone);
    if (!queue.length) { this.broadcast.lastError = 'No se encontraron números válidos.'; this.saveBroadcast(); return { error: this.broadcast.lastError }; }
    const prevToday = this.broadcast.day === today() ? this.broadcast.sentToday : 0;
    this.broadcast = { ...emptyBroadcast(), status: 'running', message: this.config.broadcastMessage + (extra.link ? '\n\n' + extra.link : '') + (/\bbaja\b/i.test(this.config.broadcastMessage) ? '' : '\n\n' + OPTOUT_NOTE), media: extra.media || null, queue, total: queue.length, day: today(), sentToday: prevToday };
    this.saveBroadcast();
    this.log(`Envío a contactos iniciado: ${queue.length} números${invalid ? ` (${invalid} inválidos descartados)` : ''}.`);
    this.runBroadcast();
    return { ok: true };
  }
  setBroadcastStatus(status) {
    const b = this.broadcast;
    if (status === 'paused' && b.status === 'running') { b.status = 'paused'; this.log('Envío a contactos en pausa.'); }
    else if (status === 'running' && b.status === 'paused') { b.status = 'running'; this.log('Envío a contactos reanudado.'); this.runBroadcast(); }
    else if (status === 'cancelled' && ['running', 'paused'].includes(b.status)) { b.status = 'cancelled'; b.queue = []; this.log('Envío a contactos cancelado.'); }
    this.saveBroadcast();
  }
  broadcastContent(item) {
    const text = fillTemplate(this.broadcast.message, item.name);
    const m = this.broadcast.media;
    if (!m) return { text };
    if (!m.file || !fs.existsSync(m.file)) throw new Error('No se encontró el archivo adjunto.');
    const buf = fs.readFileSync(m.file);
    if (m.kind === 'image') return { image: buf, caption: text };
    if (m.kind === 'video') return { video: buf, mimetype: m.mimetype, caption: text };
    return { document: buf, mimetype: m.mimetype, fileName: m.name, caption: text };
  }
  async runBroadcast() {
    if (this.bcRunning) return;
    this.bcRunning = true;
    try { await this._runBroadcast(); }
    catch (e) { this.log('Error en envío a contactos: ' + e.message); }
    finally { this.bcRunning = false; }
  }
  async _runBroadcast() {
    const b = () => this.broadcast, c = this.config;
    while (b().status === 'running' && b().queue.length && !this.stopped) {
      if (!this.isConnected || !this.rentalOk) { await sleep(30_000); continue; }
      if (b().day !== today()) { b().day = today(); b().sentToday = 0; this.saveBroadcast(); }
      if (b().sentToday >= c.broadcastDailyLimit) { await sleep(5 * 60_000); continue; }
      const item = b().queue[0];
      let skipped = false;                                     // pidió la baja: no se envía ni se espera la pausa
      try {
        const [res] = this.isOptedOut(item.number) ? [] : await this.sock.onWhatsApp(item.number);
        if (this.isOptedOut(item.number, res?.jid, res?.lid)) { b().optedOut = (b().optedOut || 0) + 1; skipped = true; }
        else if (!res?.exists) b().notOnWhatsApp++;
        else { await this.sock.sendMessage(res.jid, this.broadcastContent(item)); b().sent++; b().sentToday++; }
        b().queue.shift();
      } catch (e) {
        b().lastError = e.message;
        if (!this.isConnected) { this.saveBroadcast(); continue; }
        b().failed++; b().queue.shift();
        this.log(`No se pudo enviar a +${item.number}: ${e.message}`);
      }
      if (!b().queue.length) { b().status = 'done'; this.log(`Envío a contactos terminado: ${b().sent} enviados.`); }
      this.saveBroadcast();
      const min = c.broadcastMinDelaySec, max = Math.max(min, c.broadcastMaxDelaySec);
      if (b().queue.length && !skipped) await sleep((min + Math.random() * (max - min)) * 1000);
    }
  }

  // ---- renta ----
  extend(days) {
    const base = Math.max(Date.now(), this.config.expiresAt || 0);
    this.config.expiresAt = base + days * DAY;
    this.config.active = true;
    this.save();
    this.log(`Renta extendida ${days} días. Vence el ${new Date(this.config.expiresAt).toLocaleDateString('es-MX', { timeZone: 'America/Cancun' })}.`);
  }
}

// index.js lo reemplaza: dice si alguna de esas claves es otro número conectado al panel.
Session.isBot = () => false;
Session.officialPhone = () => '';

module.exports = { Session, DAY, localNow, contactKey };
