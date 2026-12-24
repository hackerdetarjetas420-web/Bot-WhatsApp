const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Session, DAY, localNow, contactKey } = require('./session');
const agenda = require('./agenda');
const ia = require('./ia');
const cerebro = require('./cerebro');
const guia = require('./guia');
const { CSS, DEFS, EMBLEM, icon, chevron, backIcon, signal } = require('./estilo');
const respaldo = require('./respaldo');
const { initBinCache } = require('./bin');
const { startTelegramBridge } = require('./telegram');
const tgUser = require('./telegram-user');
const users = require('./users');
const perfil = require('./perfil');
const solicitudes = require('./solicitudes');
const pagos = require('./pagos');
const tutorial = require('./tutorial');

// Un error suelto de WhatsApp (p. ej. "Connection Closed") ya no tumba todo el servidor.
process.on('unhandledRejection', e => console.error('[Multi Bot] Error no controlado:', e?.message || e));
process.on('uncaughtException', e => console.error('[Multi Bot] Excepción no controlada:', e?.message || e));

// ---- Configuración (variables de entorno en Render) ----
// ADMIN_PASSWORD  contraseña del panel (usuario: admin)
// DATA_DIR        opcional; por defecto /var/data si existe el disco
const PORT = process.env.PORT || 3000;
const PANEL_PASSWORD = process.env.ADMIN_PASSWORD || process.env.PANEL_PASSWORD || crypto.randomBytes(6).toString('hex');
if (!process.env.ADMIN_PASSWORD && !process.env.PANEL_PASSWORD) console.log('Contrasena temporal del panel (usuario admin): ' + PANEL_PASSWORD);
const DATA_DIR = process.env.DATA_DIR || (fs.existsSync('/var/data') ? '/var/data' : __dirname);
const SESS_DIR = path.join(DATA_DIR, 'sessions');
fs.mkdirSync(SESS_DIR, { recursive: true });
initBinCache(DATA_DIR);
tgUser.init(DATA_DIR);

users.init(DATA_DIR, PANEL_PASSWORD);
solicitudes.init(DATA_DIR);
pagos.init(DATA_DIR);
tutorial.init(DATA_DIR);
cerebro.init(DATA_DIR);

const app = express();
app.set('trust proxy', 1);   // Render pone un proxy delante: así req.ip es la IP real
app.use(express.urlencoded({ extended: true, limit: '30mb' }));
app.get('/healthz', (req, res) => res.send('ok'));

// Botón "Pagar": abre la pasarela del admin. Solo aparece si ya puso su enlace en /pagos.
const payButton = () => pagos.link() ? `<a class="pay" href="${esc(pagos.link())}" target="_blank" rel="noopener">Pagar</a>` : '';

// ---- Login por pasos ----
// 1) Pide solo el número.  2a) Si ya tiene cuenta: pide su contraseña.
// 2b) Si es un número vendido sin activar: pide el código de activación y una contraseña nueva.
const loginPage = (step = 'numero', { msg = '', phone = '' } = {}) => {
  const head = `<input type="hidden" name="phone" value="${esc(phone)}">
      <p>Número: <b>${esc(phone)}</b> · <a href="/login">cambiar</a></p>`;
  const forms = {
    numero: `<form method="post" action="/login"><input type="hidden" name="step" value="numero">
      <label>Número</label><input name="phone" value="${esc(phone)}" inputmode="tel" autocomplete="username" autocapitalize="none" placeholder="998 123 4567" required autofocus>
      <button>Continuar</button></form>`,
    clave: `<form method="post" action="/login"><input type="hidden" name="step" value="clave">${head}
      <label>Contraseña</label><input name="password" type="password" autocomplete="current-password" required autofocus>
      <button>Entrar</button></form>`,
    activar: `<form method="post" action="/login"><input type="hidden" name="step" value="activar">${head}
      <p><small>Es la primera vez que entras con este número. Escribe el código de activación que te dimos y crea tu contraseña.</small></p>
      <label>Código de activación</label><input name="code" autocapitalize="characters" autocomplete="one-time-code" placeholder="ABCD-2345" required autofocus>
      <label>Contraseña nueva (mínimo 8 caracteres)</label><input name="password" type="password" minlength="8" autocomplete="new-password" required>
      <label>Repite la contraseña</label><input name="password2" type="password" minlength="8" autocomplete="new-password" required>
      <button>Activar y entrar</button></form>`
  };
  return page('Entrar · Multi Bot', `<div class="auth">
  <div class="top">${EMBLEM}
  <h1>${BRAND}</h1>
  <p class="tag">${step === 'activar' ? 'Activa tu número' : step === 'clave' ? 'Bienvenido de nuevo' : 'Entra con tu número'}</p></div>
  <section>
    ${msg ? `<p role="status">${esc(msg)}</p>` : ''}
    ${forms[step] || forms.numero}
  </section>
  <p class="foot">¿Aún no tienes número? Pídeselo a tu proveedor.</p>
  </div>
  <script>(function(){var a=document.querySelector('.auth');if(a)a.style.minHeight=Math.max(0,window.innerHeight-120)+'px';
    // Acceso del admin: 5 toques en el logo o el título. Se cuentan con touchend porque Safari se come los clics
    // rápidos (los toma como doble toque). También sirve entrar a /login?admin
    var z=document.querySelector('.auth .top'),f=document.querySelector('input[name=phone]'),n=0,t=0,last=0;
    if(!z||!f||f.type==='hidden')return;
    function abrir(foco){var g=document.createElement('input');g.name='phone';g.type='text';g.required=true;g.placeholder='usuario';g.setAttribute('autocomplete','username');g.setAttribute('autocapitalize','none');g.setAttribute('autocorrect','off');g.spellcheck=false;
      var l=f.previousElementSibling;if(l)l.textContent='Usuario';var tag=document.querySelector('.auth .tag');if(tag)tag.textContent='Acceso del administrador';f.parentNode.replaceChild(g,f);f=g;z=null;if(foco)g.focus();}
    function toque(){if(!z)return;var now=Date.now();n=(now-t<2500)?n+1:1;t=now;if(n>=5)abrir(true);}
    z.addEventListener('touchend',function(e){last=Date.now();if(e.cancelable)e.preventDefault();toque();},{passive:false});
    z.addEventListener('click',function(){if(Date.now()-last>700)toque();});
    if(/[?&]admin(=|&|$)/.test(location.search))abrir(true);
  })();</script>`);
};

// ---- Activación con código (número de inventario vendido) ----
// Códigos de 8 caracteres sin letras que se confundan (O/0, I/1, L).
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => { const b = crypto.randomBytes(8); let c = ''; for (const x of b) c += CODE_ABC[x % CODE_ABC.length]; return c.slice(0, 4) + '-' + c.slice(4); };
const codeKey = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const findActivation = (phone, code) => {
  const p = users.phoneKey(phone), k = codeKey(code);
  if (!p || k.length !== 8) return null;
  return [...sessions.values()].find(s => inStock(s) && !inReview(s) && users.phoneKey(s.config.phone) === p &&
    crypto.timingSafeEqual(Buffer.from(codeKey(s.config.activation.code).padEnd(8)), Buffer.from(k))) || null;
};
// Agregar otro número comprado a una cuenta que ya existe (cliente con sesión iniciada).
const activarPage = ({ msg = '', phone = '', loggedAs = '' } = {}) => page('Activar otro número · Multi Bot', `
  <h1>Activar otro número</h1><p>Se agregará a tu cuenta (<b>${esc(loggedAs)}</b>).</p>
  <section style="max-width:420px">
    ${msg ? `<p role="status">${esc(msg)}</p>` : ''}
    <form method="post" action="/activar">
      <label>Número que compraste</label><input name="phone" value="${esc(phone)}" inputmode="tel" placeholder="998 123 4567" required autofocus>
      <label>Código de activación</label><input name="code" autocapitalize="characters" placeholder="ABCD-2345" required>
      <button>Agregar a mi cuenta</button>
    </form>
    <p style="margin-top:14px"><a href="/">Volver a mis números</a></p>
  </section>`);
function activate(s, username, name) {
  const a = s.config.activation;
  a.usedAt = Date.now(); a.usedBy = username;
  s.config.owner = username;
  if (name) s.config.client = name;
  s.config.expiresAt = a.days ? Date.now() + a.days * DAY : 0;
  s.config.expiredNotified = false; s.config.active = true;
  s.save();
  s.log(`Número activado por ${username}${a.days ? ` · renta de ${a.days} días` : ''}.`);
}
app.get('/activar', (req, res) => {
  const u = users.userFromRequest(req);
  if (!u || u.role !== 'client') return res.redirect('/login');
  res.send(activarPage({ loggedAs: users.displayName(u.username) }));
});
app.post('/activar', (req, res) => {
  const u = users.userFromRequest(req);
  if (!u || u.role !== 'client') return res.redirect('/login');
  const ip = req.ip, phone = String(req.body.phone || '').trim().slice(0, 40);
  const loggedAs = users.displayName(u.username);
  if (users.tooManyAttempts(ip)) return res.status(429).send(activarPage({ msg: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.', phone, loggedAs }));
  const s = findActivation(phone, req.body.code);
  if (!s) { users.noteFailure(ip); return res.status(400).send(activarPage({ msg: 'El número o el código no son correctos, o ese código ya se usó.', phone, loggedAs })); }
  users.clearFailures(ip);
  activate(s, u.username, '');
  res.redirect(`/s/${s.id}?bienvenida=1`);
});
app.get('/login', (req, res) => {
  if (users.userFromRequest(req)) return res.redirect('/');
  res.send(loginPage());
});
const stockByPhone = phone => { const p = users.phoneKey(phone); return p ? [...sessions.values()].find(s => inStock(s) && users.phoneKey(s.config.phone) === p) : null; };
app.post('/login', (req, res) => {
  const ip = req.ip, b = req.body;
  const phone = String(b.phone || '').trim().slice(0, 40);
  const send = (step, msg, code = 200) => res.status(code).send(loginPage(step, { msg, phone }));
  if (users.tooManyAttempts(ip)) return send('numero', 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.', 429);
  if (!phone) return send('numero');
  const hasAccount = phone.toLowerCase() === 'admin' || users.exists(phone);

  if (b.step === 'clave') {
    const user = users.checkLogin(phone, b.password || '');
    if (!user) { users.noteFailure(ip); return send('clave', 'Contraseña incorrecta.', 401); }
    users.clearFailures(ip);
    users.setSessionCookie(req, res, user.username);
    return res.redirect('/');
  }

  if (b.step === 'activar') {
    if (hasAccount) return send('clave', 'Este número ya tiene cuenta. Entra con tu contraseña.');
    const s = findActivation(phone, b.code);
    if (!s) { users.noteFailure(ip); return send(stockByPhone(phone) ? 'activar' : 'numero', 'El código de activación no es correcto.', 400); }
    if (String(b.password || '') !== String(b.password2 || '')) return send('activar', 'Las contraseñas no coinciden.');
    const username = users.phoneKey(s.config.phone);
    const r = users.create(username, b.password, '');
    if (r.error) return send('activar', r.error);
    users.clearFailures(ip);
    activate(s, username, '');
    users.setSessionCookie(req, res, username);
    return res.redirect(`/s/${s.id}?bienvenida=1`);
  }

  // Paso 1: ¿qué hay con este número?
  if (hasAccount) return send('clave');
  if (stockByPhone(phone)) return send('activar');
  users.noteFailure(ip);   // evita que alguien pruebe números al azar sin límite
  return send('numero', 'Ese número no está registrado. Revisa que esté bien escrito o contacta a tu proveedor.', 404);
});
app.post('/logout', (req, res) => { users.clearSessionCookie(res); res.redirect('/login'); });

// Todo lo demás requiere sesión iniciada.
app.use((req, res, next) => {
  // La página que se adelanta al tocar vale unos segundos; nunca se comparte entre usuarios.
  if (req.method === 'GET') res.setHeader('Cache-Control', req.headers['x-prefetch'] ? 'private, max-age=5' : 'private, no-cache');
  const user = users.userFromRequest(req);
  if (!user) return req.method === 'GET' ? res.redirect('/login') : res.status(401).send('Tu sesión expiró. <a href="/login">Entra de nuevo</a>.');
  req.user = user;
  req.isAdmin = user.role === 'admin';
  req.isSeller = user.role === 'seller';
  // El vendedor solo entra a lo suyo: todo lo que no esté en esta lista queda cerrado.
  if (req.isSeller && !/^\/(vender(\/.*)?|mas|cuenta|tutorial(\/video)?|sugerencias)$/.test(req.path)) return req.method === 'GET' && req.path === '/' ? res.redirect('/vender') : res.status(403).send('Tu cuenta de vendedor no tiene acceso a esta parte. <a href="/vender">Volver</a>');
  next();
});
const adminOnly = (req, res, next) => req.isAdmin ? next() : res.status(403).send('Solo el administrador puede hacer esto.');

// ---- Importar el bot anterior (un solo número) si existe y aún no hay números ----
(function migrateLegacy() {
  const oldAuth = process.env.AUTH_DIR ? path.resolve(process.env.AUTH_DIR) : path.join(DATA_DIR, 'auth_info');
  const oldCfg = path.join(DATA_DIR, 'config.json');
  if (fs.readdirSync(SESS_DIR).length || !fs.existsSync(path.join(oldAuth, 'creds.json'))) return;
  const id = crypto.randomBytes(4).toString('hex');
  const dir = path.join(SESS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(oldAuth, path.join(dir, 'auth'), { recursive: true });
  let old = {};
  try { old = JSON.parse(fs.readFileSync(oldCfg, 'utf8')); } catch {}
  const keep = ['intervalMinutes', 'scheduledMessage', 'blockedWords', 'blockLinks', 'maxMessagesPerWindow', 'windowSeconds',
    'warningsBeforeKick', 'adminNumbers', 'enabled', 'profileStatus', 'defaultCountryCode', 'broadcastMessage',
    'broadcastDailyLimit', 'broadcastMinDelaySec', 'broadcastMaxDelaySec'];
  const cfg = { name: 'Mi número (bot anterior)', client: 'Yo', createdAt: Date.now(), expiresAt: 0, active: true,
    groupJids: Array.isArray(old.groupJids) ? old.groupJids : old.groupJid ? [old.groupJid] : [] };
  for (const k of keep) if (old[k] !== undefined) cfg[k] = old[k];
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
  // Se renombra la sesión vieja para que nunca se usen las dos a la vez.
  fs.renameSync(oldAuth, oldAuth + '_importado');
  console.info('[Multi Bot] Se importó el número del bot anterior con sus grupos y reglas.');
})();

// ---- Sesiones ----
const sessions = new Map();
for (const id of fs.readdirSync(SESS_DIR)) {
  const dir = path.join(SESS_DIR, id);
  try { if (fs.statSync(dir).isDirectory()) sessions.set(id, new Session(dir, id)); }
  catch (e) { console.error(`[Multi Bot] No se pudo cargar el número ${id}: ${e.message}`); }
}
// Arranca las conexiones de una en una para no saturar al iniciar.
// Los números en inventario (sin activar) no se conectan: todavía no tienen WhatsApp.
const inStock = s => Boolean(s.config.activation && !s.config.activation.usedAt);
(async () => { for (const s of sessions.values()) { if (inStock(s) || !(s.hasSession || s.config.linkedAt)) continue; s.connect(); await new Promise(r => setTimeout(r, 2500)); } })();

// Puente de Telegram → WhatsApp: reenvía a los números que lo tengan activado.
startTelegramBridge(async ({ text }) => {
  const targets = [...sessions.values()].filter(s => s.config.telegramBridgeEnabled && s.isConnected && s.rentalOk && s.config.telegramGroupJid);
  if (!targets.length) { console.info('[Telegram] Llegó un mensaje del canal pero ningún número lo tiene activado/conectado con grupo destino.'); return; }
  for (const s of targets) { try { await s.forwardTelegram(text); } catch (e) { s.log('Error al reenviar de Telegram: ' + e.message); } }
});

// ---- Vigilancia: rentas por vencer, números caídos y resumen semanal ----
// Solo estorba si ese otro número también contesta solo: con el bot apagado lo usa una persona.
Session.isBot = keys => [...sessions.values()].some(s => !inStock(s) && s.config.autoReplyEnabled && s.rentalOk && s.config.phone && keys.includes(contactKey(s.config.phone)));
// Los avisos salen de un número PROPIO del admin, nunca del de un cliente.
// Si hay un número oficial conectado, salen de ese.
const isOfficial = s => Boolean(s.config.official) && !s.config.owner && !s.config.activation;
const officialLine = () => [...sessions.values()].find(isOfficial);
Session.officialPhone = () => officialLine()?.config.phone || '';
const adminSender = except => { const ok = s => s !== except && s.isConnected && s.rentalOk && !s.config.owner && s.usesGeneral, o = officialLine(); return o && ok(o) ? o : [...sessions.values()].find(ok); };
async function sendFromAdmin(to, text, except) {
  const d = digits(to), phone = d.length === 10 ? '52' + d : d;
  const from = phone && adminSender(except);
  if (!from || users.phoneKey(from.config.phone) === users.phoneKey(phone)) return false;
  try {
    const [r] = await from.sock.onWhatsApp(phone);
    if (!r?.exists) return false;
    await from.sock.sendMessage(r.jid, { text }); return true;
  } catch (e) { from.log('No se pudo mandar un aviso: ' + e.message); return false; }
}
const clientPhone = s => s.ownerPhone || s.config.phone || (/^\d{10}$/.test(s.config.owner || '') ? s.config.owner : '');
let watching = false;
async function vigilar() {
  if (watching) return; watching = true;
  try {
    const now = localNow(), hour = Math.floor(now.min / 60);
    for (const s of [...sessions.values()]) {
      if (inStock(s) || s.deleted) continue;
      const c = s.config;
      // Número caído: se espera 10 minutos por si vuelve solo.
      const down = !s.isConnected && (c.linkedAt || s.needsRelink);
      if (!down) { if (c.downSince) { c.downSince = 0; c.downNotified = 0; s.save(); } }
      else {
        if (!c.downSince) { c.downSince = Date.now(); s.save(); }
        if (!c.downNotified && Date.now() - c.downSince > 10 * 60000 && adminSender(s)) {
          c.downNotified = Date.now(); s.save();
          const fix = s.needsRelink ? 'Hay que volver a vincularlo en el panel → Conexión.' : 'Sigue intentando reconectarse solo.';
          if (await sendFromAdmin(supportPhone(), `⚠️ El número *${s.label}* está desconectado de WhatsApp. ${fix}`, s)) s.log('Aviso de desconexión enviado al admin.');
          if (c.owner && s.needsRelink) await sendFromAdmin(clientPhone(s), `⚠️ Tu bot *${s.label}* se desconectó de WhatsApp y no está contestando. Entra a tu panel → Conexión para vincularlo de nuevo.`, s);
        }
      }
      if (hour < 9 || hour >= 20) continue;                                    // lo demás, solo en horario de día
      // Renta: aviso a 3 días y el mismo día. La clave lleva la fecha: al renovar se avisa de nuevo.
      if (c.owner && c.active && c.expiresAt && !s.expired && adminSender(s)) {
        const left = Math.round((Date.parse(localNow(c.expiresAt).day) - Date.parse(now.day)) / DAY);
        const key = left === 0 ? c.expiresAt + ':0' : left <= 3 ? c.expiresAt + ':3' : '';
        if (key && c.rentNotified !== key) {
          c.rentNotified = key; s.save();
          const when = left === 0 ? 'vence *hoy*' : left === 1 ? 'vence *mañana*' : `vence en *${left} días*`;
          const ok = await sendFromAdmin(clientPhone(s), `⏰ ${isTrial(s) ? 'La prueba gratis' : 'La renta'} de tu bot *${s.label}* ${when}.\n${pagos.link() ? `Paga aquí para no quedarte sin servicio:\n${pagos.link()}\n\nCuando pagues, avísanos en tu panel → Pedir ayuda.` : 'Escríbenos para renovarla.'}`, s);
          s.log(ok ? 'Aviso de renta enviado al cliente.' : 'No se pudo mandar el aviso de renta al cliente.');
        }
      }
      // Resumen de la semana: los lunes.
      if (now.dow === 1 && c.weeklyEnabled && c.weeklySent !== now.day && s.ownerPhone && s.isConnected && s.rentalOk) {
        c.weeklySent = now.day; s.save();
        const text = s.weeklyText();
        if (text && await s.notifyOwner(text)) s.log('Resumen semanal enviado.');
      }
    }
  } finally { watching = false; }
}

// Reloj global: avisos programados y vencimientos de renta.
setInterval(() => {
  for (const s of sessions.values()) {
    if (s.expired && !s.config.expiredNotified) { s.config.expiredNotified = true; s.save(); if (isTrial(s)) sendFromAdmin(supportPhone(), `🎁 Terminó la prueba gratis de ${s.config.sale.client} (${fmtPhone(s.config.phone)}). Su bot quedó en pausa. Si te paga, entra a su número → Renta y toca +30 días.`, s).catch(() => {}); s.log('⏰ La renta venció: avisos, moderación y envíos quedan en pausa hasta que la renueves.'); }
    s.tickAvisos().catch(e => s.log('Error en avisos: ' + e.message));
    s.tickHandoffs().catch(e => s.log('Error al regresar el bot: ' + e.message));
    s.tickSchedules().catch(e => s.log('Error en mensajes programados: ' + e.message));
  }
  cerebro.tick();
  vigilar().catch(e => console.error('[Vigilancia] ' + e.message));
}, 60 * 1000);

// ---- Utilidades de panel ----
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const digits = s => String(s || '').replace(/\D/g, '');
const fmtDate = ms => ms ? new Date(ms).toLocaleDateString('es-MX', { timeZone: 'America/Cancun', day: 'numeric', month: 'short', year: 'numeric' }) : 'Sin vencimiento';
const toInputDate = ms => ms ? new Date(ms - 5 * 3600 * 1000).toISOString().slice(0, 10) : '';
// Fecha "AAAA-MM-DD" → fin de ese día en hora de Cancún (UTC-5)
const fromInputDate = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59) + 5 * 3600 * 1000 : 0; };
// Números de 10 dígitos con espacios (998 123 4567); los de WhatsApp con lada, con +.
const showPhone = v => /^\d{10}$/.test(String(v)) ? `${String(v).slice(0, 3)} ${String(v).slice(3, 6)} ${String(v).slice(6)}` : /^521?\d{10}$/.test(String(v)) ? showPhone(String(v).slice(-10)) : /^\d{11,15}$/.test(String(v)) ? '+' + v : String(v);
// Cada cliente solo ve los números que el admin le asignó (config.owner). El admin ve todos.
const canSee = (req, s) => req.isAdmin || (!!s.config.owner && s.config.owner === req.user.username);
const visibleSessions = req => [...sessions.values()].filter(s => canSee(req, s));
const get = (req, res) => {
  const s = sessions.get(req.params.id);
  if (!s || !canSee(req, s)) { res.status(404).send('No existe ese número.'); return null; }
  return s;
};
const ownerOptions = selected => `<option value="">— Solo yo (admin) —</option>` + users.list().filter(u => !u.seller).map(u =>
  `<option value="${esc(u.username)}" ${selected === u.username ? 'selected' : ''}>${esc(u.name ? u.name + ' (' + u.username + ')' : u.username)}${u.active ? '' : ' · desactivado'}</option>`).join('');
const selectStyle = '';
const topBar = req => {
  const at = req.path || '/', n = req.isAdmin ? solicitudes.openCount() : solicitudes.unseen(req.user.username);
  const tabs = req.isAdmin
    ? [['/', 'lineas', 'Números'], ['/solicitudes', 'solicitudes', 'Solicitudes', n], ['/inventario', 'inventario', 'Inventario', [...sessions.values()].filter(inReview).length], ['/mas', 'mas', 'Más']]
    : req.isSeller ? [['/vender', 'inventario', 'Vender'], ['/vender/clientes', 'grupos', 'Mis clientes'], ['/tutorial', 'tutorial', 'Tutorial'], ['/mas', 'mas', 'Más']]
    : [['/', 'lineas', 'Mis números'], ['/asistente', 'asistente', 'Asistente'], ['/ayuda', 'ayuda', 'Ayuda', n], ['/mas', 'mas', 'Más']];
  const current = tabs.find(([h]) => h === at)?.[0] || (at.startsWith('/s/') ? '/' : '/mas');
  return `<nav class="bar" aria-label="Principal">${tabs.map(([h, ic, t, c]) => `<a href="${h}"${h === current ? ' class="on" aria-current="page"' : ''}>${icon(ic)}${t}${c ? `<span class="count">${c}</span>` : ''}</a>`).join('')}</nav>`;
};
const title = (ic, text) => `<div class="title"><span class="ic">${icon(ic)}</span><h1>${text}</h1></div>`;
const tileLink = (href, ic, name, info, count) => `<a class="tile" href="${href}"><span class="ic">${icon(ic)}</span><span class="tx"><b>${name}</b>${info ? `<small>${esc(info)}</small>` : ''}</span>${count ? `<span class="count">${count}</span>` : ''}${chevron}</a>`;

// Estado de la línea: [color, texto]. Rojo solo si ya estaba vinculada y se cayó.
function lineState(s) {
  if (s.isConnected) return ['ok', 'Conectado'];
  if (s.needsRelink) return ['bad', s.connection];
  if (s.config.linkedAt) return ['bad', 'Desconectado'];
  if (['Escanea el QR', 'Conectando'].includes(s.connection)) return ['warn', s.connection === 'Conectando' ? 'Conectando' : 'Por vincular'];
  return ['off', 'Sin vincular'];
}
function rentalState(s) {
  if (!s.config.active) return ['warn', 'Pausado'];
  if (!s.config.expiresAt) return ['off', 'Sin vencimiento'];
  const d = s.daysLeft;
  if (d <= 0) return ['bad', isTrial(s) ? 'Prueba terminada' : 'Renta vencida'];
  if (d <= 3) return ['warn', `Vence en ${d} día${d === 1 ? '' : 's'}`];
  return ['off', 'Vence ' + fmtDate(s.config.expiresAt)];
}
const badge = ([cls, text]) => `<span class="badge ${cls}">${esc(text)}</span>`;
const rentalBadge = s => badge(rentalState(s)), connBadge = s => badge(lineState(s));



const BRAND = 'Absolute Data Multi Bot';
// Respuesta inmediata al tocar: marca lo tocado, muestra avance y adelanta la carga de la siguiente pantalla.
const TOUCH = `<script>(function(){var d=document,seen={};
  function link(e){var a=e.target.closest&&e.target.closest('a[href]');return a&&a.origin===location.origin&&!a.target&&!a.hasAttribute('download')&&!/^\\/(ayuda|respaldo\\/)/.test(a.pathname)?a:null;}
  d.addEventListener('touchstart',function(e){var a=link(e);if(!a||a.href===location.href)return;var t=Date.now();if(seen[a.href]&&t-seen[a.href]<4000)return;seen[a.href]=t;fetch(a.href,{headers:{'X-Prefetch':'1'},credentials:'same-origin'}).catch(function(){});},{passive:true});
  d.addEventListener('click',function(e){if(!e.defaultPrevented&&link(e)&&link(e).href.split('#')[0]!==location.href.split('#')[0])d.documentElement.classList.add('go');});
  d.addEventListener('submit',function(e){if(e.defaultPrevented||/respaldo/.test(e.target.action))return;var b=e.submitter||e.target.querySelector('button:not([type=button])');d.documentElement.classList.add('go');if(b){b.setAttribute('aria-busy','true');setTimeout(function(){b.disabled=true;},0);setTimeout(reset,40000);}});
  function reset(){d.documentElement.classList.remove('go');d.querySelectorAll('[aria-busy]').forEach(function(b){b.disabled=false;b.removeAttribute('aria-busy');});}
  addEventListener('pageshow',reset);})();</script>`;
const page = (title, body, refresh = 0) => `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover,interactive-widget=resizes-visual">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<meta name="theme-color" content="#000000"><title>${esc(title)}</title><style>${CSS}</style>${DEFS}${body}${TOUCH}</html>`;

// ---- Panel principal ----
app.get('/', (req, res) => {
  const stock = [...sessions.values()].filter(inStock).length;
  const list = visibleSessions(req).filter(s => !inStock(s)).sort((a, b) => (a.config.expiresAt || Infinity) - (b.config.expiresAt || Infinity));
  const connected = list.filter(s => s.isConnected).length;
  const soon = list.filter(s => s.config.active && s.daysLeft !== null && s.daysLeft > 0 && s.daysLeft <= 3).length;
  const expired = list.filter(s => s.expired).length;
  const fallen = list.filter(s => s.config.downSince && !s.isConnected);
  const order = { bad: 0, warn: 1, ok: 2, off: 3 };
  const lines = [...list].sort((a, b) => order[lineState(a)[0]] - order[lineState(b)[0]]).map(s => {
    const [cls, text] = lineState(s), rent = rentalState(s), phone = s.config.phone ? showPhone(s.config.phone) : '';
    const sub = [users.phoneKey(phone) !== users.phoneKey(s.label) ? phone : '', s.config.client || (req.isAdmin && s.config.owner ? users.displayName(s.config.owner) : '')].filter(x => x && x !== s.label).join(', ');
    return `<a class="line" href="/s/${s.id}" data-q="${esc([s.label, s.config.phone, s.config.client, s.config.owner].join(' ').toLowerCase())}">${signal(cls)}<span class="tx"><b>${esc(s.label)}</b><small>${esc(sub || (req.isAdmin ? 'Sin cliente' : 'Toca para abrir'))}</small><span class="st"><span class="badge ${cls}">${esc(text)}</span><span class="badge ${rent[0]}">${esc(rent[1])}</span>${isOfficial(s) ? '<span class="badge ok">Oficial</span>' : ''}</span></span>${chevron}</a>`; }).join('');
  const mineable = req.isAdmin ? list.filter(s => s.isConnected && !s.config.owner && !s.usesGeneral).slice(0, 3) : [];
  const withPend = list.filter(s => s.pending.length);
  const pend = list.reduce((n, s) => n + s.pending.length, 0);
  const lost = list.filter(s => lineState(s)[0] === 'bad').length;   // solo los que ya estaban vinculados y se cayeron
  const summary = list.length > 1 ? `<ul class="sum"><li class="${connected ? 'ok' : ''}"><b>${connected}</b>Conectados</li><li class="${lost ? 'bad' : ''}"><b>${lost}</b>Sin conexión</li><li class="${soon ? 'warn' : ''}"><b>${soon}</b>Por vencer</li><li class="${expired ? 'bad' : ''}"><b>${expired}</b>Vencidos</li></ul>` : '';
  const finder = list.length > 6 ? `<input class="find" id="find" type="search" placeholder="Buscar número o cliente" aria-label="Buscar número o cliente">` : '';
  const finderJs = list.length > 6 ? `<script>(function(){var f=document.getElementById('find'),l=document.querySelectorAll('.line');f.addEventListener('input',function(){var q=f.value.toLowerCase().trim(),d=q.replace(/\\D/g,'');l.forEach(function(x){var t=x.dataset.q;x.hidden=!(t.indexOf(q)>-1||(d.length>2&&t.replace(/\\D/g,'').indexOf(d)>-1));});});})();</script>` : '';
  const lineList = list.length ? finder + `<div class="lines">${lines}</div>` + finderJs : '';
  const fallenHtml = fallen.map(s => `<div class="alert"><div><b>${esc(s.label)} no está contestando</b><small>Sin conexión ${ago(s.config.downSince)}</small></div><a class="btn" href="/s/${s.id}?ver=conexion">Conectar</a></div>`).slice(0, 3).join('') + (fallen.length > 3 ? `<p>Y ${fallen.length - 3} más sin conexión.</p>` : '');
  if (!req.isAdmin) return res.send(page('Multi Bot', `${topBar(req)}
  <p class="brand">${BRAND}</p><h1>Mis números</h1>${fallenHtml}${summary}
  ${lineList || '<section><h2>Todavía no tienes números</h2><p>Si ya compraste uno, actívalo con el código que te dieron.</p><a class="btn" href="/activar">Activar un número</a></section>'}`));
  const tgMsg = req.query.tg ? `<p class="note">${esc(String(req.query.tg))}</p>` : '';
  const tgReady = tgUser.ready();
  const tgBox = `<section><h2>Puente de Telegram (cuenta de usuario)</h2>
    <p><small>Estado: <b>${esc(tgUser.status())}</b></small></p>${tgMsg}
    ${tgUser.configured() ? '' : '<p class="note">Falta poner <b>TELEGRAM_API_ID</b> y <b>TELEGRAM_API_HASH</b> en Render → Environment.</p>'}
    ${tgReady
      ? '<form method="post" action="/tg/logout"><button>Cerrar sesión de Telegram</button></form>'
      : `<form method="post" action="/tg/send-code">
           <label>Tu número de Telegram (con código de país, ej. +521551234...)</label>
           <input name="phone" placeholder="+52..." required>
           <button>1) Enviar código</button>
         </form>
         <form method="post" action="/tg/sign-in">
           <label>Código que te llegó por Telegram</label><input name="code" placeholder="12345">
           <label>Contraseña (solo si tienes verificación en 2 pasos)</label><input name="password" type="password" placeholder="(opcional)">
           <button>2) Confirmar</button>
         </form>`}
    <p><small>Esto conecta UNA cuenta de Telegram que el bot usa para consultar a tu bot de Telegram. Luego, en cada número, activa el puente y pon el bot destino.</small></p>
  </section>`;
  if (req.query.ver === 'agregar' || req.query.ver === 'telegram') return res.send(page('Multi Bot', `${topBar(req)}
  <a class="back" href="/">${backIcon}Todos los números</a>
  ${req.query.ver === 'agregar' ? `<section><h2>Agregar número</h2><p><small>Para vender eSIMs con código de acceso usa <a href="/inventario">Inventario</a>.</small></p>
    <form method="post" action="/sessions">
      <label>Nombre (para identificarlo)</label><input name="name" placeholder="Ej. eSIM 01" required>
      <label>Cliente que lo renta</label><input name="client" placeholder="Ej. Juan Pérez">
      <label>Usuario que lo puede ver y configurar</label><select name="owner" style="${selectStyle}">${ownerOptions('')}</select>
      <label>Días de renta (0 = sin vencimiento)</label><input name="days" type="number" min="0" value="30">
      <label>Notas</label><input name="notes" placeholder="Precio, teléfono del cliente, etc.">
      <button>Crear y mostrar QR</button>
    </form>
    <p><small>Después de crearlo, escanea el QR con el teléfono de ese número (WhatsApp → Dispositivos vinculados).</small></p>
  </section>` : tgBox}`));
  res.send(page('Multi Bot', `${topBar(req)}
  <p class="brand">${BRAND}</p><div class="head"><h1>Números</h1><a class="btn" href="/?ver=agregar">Agregar</a></div>${fallenHtml}${summary}
  ${lineList || '<section><h2>Agrega tu primer número</h2><p>Conéctalo a tu WhatsApp o véndelo con código desde Inventario.</p></section>'}
  <div class="tiles" style="margin-top:16px">${tileLink('/inventario', 'inventario', 'En inventario', stock ? stock + ' por vender' : 'Sin números por vender')}${pend ? `${tileLink(withPend.length === 1 ? `/s/${withPend[0].id}/conocimiento?ver=pendientes` : '/pendientes', 'pendientes', 'Preguntas sin contestar', 'Toca para enseñarle', pend)}` : ''}</div>
  ${adminSender() ? '' : mineable.length ? `<section><h2>¿Cuál número es tuyo?</h2><p>Márcalo para que conteste con tus respuestas, use lo que aprende Absolute IA y te mande los avisos.</p>${mineable.map(s => `<form method="post" action="/s/${s.id}/mio"><button>${esc(s.label)} es mío</button></form>`).join('')}</section>` : '<p>Conecta un número tuyo (sin cliente asignado) para que salgan los avisos de renta, desconexión y solicitudes.</p>'}`));
});

app.get('/pendientes', (req, res) => {
  const list = visibleSessions(req).filter(s => !inStock(s) && s.pending.length).sort((a, b) => b.pending.length - a.pending.length);
  res.send(page('Preguntas sin contestar · Multi Bot', `${topBar(req)}
  <a class="back" href="/">${backIcon}Todos los números</a>${title('pendientes', 'Preguntas sin contestar')}<p>Elige el número al que le vas a enseñar.</p>
  ${list.length ? `<div class="tiles">${list.map(s => tileLink(`/s/${s.id}/conocimiento?ver=pendientes`, 'lineas', esc(s.label), '', s.pending.length)).join('')}</div>` : `<section><div class="empty">${icon('pendientes')}<p>No hay preguntas pendientes.</p></div></section>`}`));
});
// "Es mío": usa tus respuestas y lo que sabe Absolute IA, y sirve para mandarte avisos.
app.post('/s/:id/mio', adminOnly, (req, res) => { const s = get(req, res); if (!s) return; if (!s.config.owner) { s.config.useGeneralKnowledge = 'si'; s.save(); s.log('Marcado como número tuyo: ya usa tus respuestas y lo de Absolute IA.'); } res.redirect('/'); });
app.get('/mas', (req, res) => res.send(page('Más · Multi Bot', `${topBar(req)}
  <div class="me"><div><h1>Más</h1><span class="pill">${icon(req.isAdmin ? 'moderacion' : 'persona')}Entraste como ${esc(req.isAdmin ? 'admin' : showPhone(users.displayName(req.user.username)))}</span></div>${EMBLEM}</div>
  ${req.isAdmin ? `<h2 class="mt big">${icon('configurar')}Negocio</h2><div class="tiles">${tileLink('/pagos', 'pagos', 'Pagos', pagos.link() ? 'Botón Pagar activo' : 'Falta tu enlace de cobro')}${tileLink('/vendedores', 'persona', 'Vendedores', users.sellerCount() + ' de ' + users.MAX_SELLERS)}${tileLink('/usuarios', 'grupos', 'Usuarios', users.userCount() + ' con acceso')}</div>
  <h2 class="mt big">${icon('ayuda')}Ayuda</h2><div class="tiles">${tileLink('/tutorial', 'tutorial', 'Tutorial', tutorial.info() ? 'Mira cómo se usa' : req.isAdmin ? 'Falta subir el video' : 'Muy pronto')}${tileLink('/sugerencias', 'sugerencias', 'Sugerencias', req.isAdmin ? 'Ideas para mejorar la app' : 'Dinos qué te gustaría', req.isAdmin ? solicitudes.ideas().filter(x => !x.done).length : 0)}${req.isSeller ? '' : tileLink('/asistente', 'asistente', 'Asistente', 'Te enseña a usar la app')}</div>
  <h2 class="mt big">${icon('ajustes')}Sistema</h2><div class="tiles">${tileLink('/?ver=telegram', 'telegram', 'Telegram', tgUser.status())}${tileLink('/respaldo', 'respaldo', 'Respaldo', 'Descargar o restaurar tus datos')}${tileLink('/limpiar', 'eliminar', 'Borrar números sin vincular', unlinked().length + ' sin WhatsApp')}${tileLink('/cuenta', 'clave', 'Mi contraseña', 'Cambiar tu contraseña')}</div>`
    : `<div class="tiles">${req.isSeller ? '' : tileLink('/activar', 'agregar', 'Activar otro número', 'Con el código que te dieron')}${tileLink('/cuenta', 'clave', 'Mi contraseña', 'Cambiar tu contraseña')}</div><h2 class="mt big">${icon('ayuda')}Ayuda</h2><div class="tiles">${tileLink('/tutorial', 'tutorial', 'Tutorial', tutorial.info() ? 'Mira cómo se usa' : req.isAdmin ? 'Falta subir el video' : 'Muy pronto')}${tileLink('/sugerencias', 'sugerencias', 'Sugerencias', req.isAdmin ? 'Ideas para mejorar la app' : 'Dinos qué te gustaría', req.isAdmin ? solicitudes.ideas().filter(x => !x.done).length : 0)}</div>`}
  <form method="post" action="/logout" style="margin-top:8px"><button class="ghost">Cerrar sesión</button></form>`)));

const cleanOwner = v => { const u = String(v || '').trim().toLowerCase(); return users.exists(u) && !users.isSeller(u) ? u : ''; };

app.post('/sessions', adminOnly, (req, res) => {
  const id = crypto.randomBytes(4).toString('hex');
  const dir = path.join(SESS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const s = new Session(dir, id);
  const days = Math.max(0, Number(req.body.days) || 0);
  Object.assign(s.config, {
    name: String(req.body.name || '').trim().slice(0, 40) || 'Número ' + (sessions.size + 1),
    client: String(req.body.client || '').trim().slice(0, 60),
    notes: String(req.body.notes || '').trim().slice(0, 300),
    owner: cleanOwner(req.body.owner),
    createdAt: Date.now(), expiresAt: days ? Date.now() + days * DAY : 0, active: true
  });
  s.save();
  sessions.set(id, s);
  s.log('Número creado.');
  s.connect();
  res.redirect('/s/' + id + '?ver=conexion&modo=qr');
});

// ---- Página de cada número ----
app.get('/s/:id', (req, res) => {
  const s = get(req, res); if (!s) return;
  const c = s.config, b = s.broadcast;
  const waiting = !s.isConnected && (Boolean(s.pairingCode) || (req.query.modo === 'qr' && ['Escanea el QR', 'Conectando'].includes(s.connection)));
  // Vincular: primero con código (sirve en el mismo celular que tiene WhatsApp); abajo, la opción del QR.
  const modoQr = req.query.modo === 'qr';
  const linePhone = users.phoneKey(c.phone || c.activation?.phone || '');
  const pairPhone = linePhone.length === 10 ? '52' + linePhone : linePhone;
  const pairForm = (label) => `<form method="post" action="/s/${s.id}/pairing">
      <label>Número de WhatsApp a vincular (con lada de país, sin +)</label>
      <input name="phone" inputmode="numeric" value="${esc(pairPhone)}" placeholder="52998..." required>
      <button>${label}</button></form>`;
  const conn = s.isConnected
    ? `<p>✅ Conectado${c.phone ? ' como <b>+' + esc(c.phone) + '</b>' : ''}.</p>`
    : s.needsRelink
      ? `<p>Estado: <b>${esc(s.connection)}</b>${s.lastError ? ` · <small>${esc(s.lastError)}</small>` : ''}</p><p><small>Usa el botón de abajo para vincular de nuevo.</small></p>`
      : `${s.pairingCode
          ? `<p>Tu código de vinculación. Úsalo antes de las <b>${new Date(s.pairUntil || Date.now()).toLocaleTimeString('es-MX', { timeZone: 'America/Cancun', hour: 'numeric', minute: '2-digit' })}</b>:</p>
             <p style="font-size:34px;font-weight:800;letter-spacing:.18em;color:var(--gold-light);margin:6px 0 10px">${esc(s.pairingCode)}</p>
             <ol style="color:var(--muted);padding-left:20px;margin:0 0 12px">
               <li>Abre <b>WhatsApp</b> en el número que vas a vincular.</li>
               <li>Ve a <b>Dispositivos vinculados</b> → <b>Vincular un dispositivo</b>.</li>
               <li>Toca <b>“Vincular con el número de teléfono”</b> y escribe este código.</li>
             </ol>
             <p><small>Esta página se actualiza sola cuando quede conectado.</small></p>
             <details><summary style="cursor:pointer;color:var(--gold-light)">Generar otro código</summary>${pairForm('Generar otro código')}</details>`
          : `${s.pairError ? `<p class="note">${esc(s.pairError)}</p>` : ''}<p>Vincula tu WhatsApp con un código, sin escanear nada. Funciona aunque tengas este panel en el mismo celular.</p>
             ${pairForm('Obtener código de vinculación')}`}
         <hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
         ${modoQr && s.qr
           ? `<p><b>Vincular con QR</b></p><img style="width:230px;max-width:100%;background:#fff;padding:8px;border-radius:12px" src="${s.qr}">
              <p><small>Desde otro celular o computadora: WhatsApp → Dispositivos vinculados → Vincular un dispositivo, y escanea. La página se actualiza sola.</small></p>`
           : modoQr && ['Conectando', 'Escanea el QR'].includes(s.connection)
             ? '<p><small>Preparando el QR… la página se actualiza sola.</small></p>'
             : `<form method="post" action="/s/${s.id}/connect"><input type="hidden" name="modo" value="qr"><button class="ghost">Vincular con QR</button></form>
                ${['Escanea el QR', 'Conectando', 'Desconectado'].includes(s.connection) && !s.lastError ? '' : `<p><small>Estado: ${esc(s.connection)}${s.lastError ? ' · ' + esc(s.lastError) : ''}</small></p>`}`}`;
  const known = new Set(s.groupList.map(g => g.id));
  const groups = [...s.groupList.map(g => ({ id: g.id, name: g.subject })), ...c.groupJids.filter(id => !known.has(id)).map(id => ({ id, name: id + ' (no disponible ahora)' }))]
    .map(g => `<label class="grp"><input type="checkbox" name="groupJids" value="${esc(g.id)}" ${s.isManagedGroup(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('') || '<p><small>No hay grupos cargados. Conecta el número y agrégalo a tus grupos.</small></p>';
  const bStatus = { idle: 'Sin envío', running: 'Enviando…', paused: 'En pausa', done: 'Terminado', cancelled: 'Cancelado' }[b.status] || b.status;
  const bActive = ['running', 'paused'].includes(b.status);
  const A = req.isAdmin;
  // Cada parte se abre desde el menú: { icono, nombre, resumen, html } o { href } si tiene su propia página.
  const on = v => v ? 'Activado' : 'Apagado';
  const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const fmtTime = ms => new Date(ms).toLocaleString('es-MX', { timeZone: 'America/Cancun', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const VIEWS = {
    configurar: { name: 'Configura tu bot', info: () => c.profile ? 'Contesta como ' + (c.profile.negocio || s.label) : 'Empieza aquí: datos de tu negocio', href: `/s/${s.id}/configurar` },
    conocimiento: { name: 'Enseñarle respuestas', info: () => (c.autoReplyRules || []).length + ' respuestas guardadas', href: `/s/${s.id}/conocimiento` },
    pendientes: { name: 'Preguntas sin contestar', info: () => s.pending.length ? s.pending.length + ' por enseñar' : 'Nada pendiente', href: `/s/${s.id}/conocimiento?ver=pendientes` },
    respuestas: { name: 'Saludo y mensajes', info: () => 'Bienvenida, notas de voz e IA', html: () => `<form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="respuestas"><section><h2>Saludo y mensajes</h2>
    <p><small>El bot responde solo a los clientes que te escriben al privado de este número.</small></p>
    <label class="chk"><input type="checkbox" name="autoReplyEnabled" ${c.autoReplyEnabled ? 'checked' : ''}> Bot encendido</label>
    <label>Saludo para quien escribe por primera vez</label>
    <textarea name="autoReplyWelcome" rows="3">${esc(c.autoReplyWelcome)}</textarea>
    <label>Qué contesta si no entiende</label>
    <textarea name="autoReplyFallback" rows="2" placeholder="¿Me lo explicas de otra forma? También puedes preguntar por precios, horarios o ubicación.">${esc(c.autoReplyFallback || '')}</textarea>
    <label class="chk"><input type="checkbox" name="audioEnabled" ${c.audioEnabled ? 'checked' : ''}> Entender notas de voz (hasta 3 minutos)</label>
    ${ia.ready() ? '' : `<p role="status">${A ? 'Para la IA y las notas de voz falta tu clave: ponla en Render, Environment, como <b>GROQ_API_KEY</b>.' : 'Las notas de voz y la IA todavía no están disponibles en tu plan.'}</p>`}
    <label>Instrucciones para la IA (opcional)</label>
    <textarea name="aiPrompt" rows="3" maxlength="2000" placeholder="Somos una pizzería en Cancún. Solo entrega a domicilio.">${esc(c.aiPrompt || '')}</textarea>
    <details class="more"><summary>Más opciones</summary>
    <label>Respuesta cuando mandan una foto, audio o archivo</label>
    <textarea name="autoReplyMedia" rows="2">${esc(c.autoReplyMedia)}</textarea>
    <label>No repetir la bienvenida al mismo contacto (minutos)</label>
    <input name="autoReplyCooldownMin" type="number" min="0" value="${c.autoReplyCooldownMin}">
    ${A ? `<label>Máximo de notas de voz al día en este número</label><input name="audioPerDay" type="number" min="0" max="1000" value="${esc(c.audioPerDay)}">` : ''}
    ${A ? `<label>Mensaje para el DUEÑO (cuando escribe un número de "admin": se presenta en vez de vender)</label>
    <textarea name="ownerWelcome" rows="3">${esc(c.ownerWelcome || '')}</textarea>` : ''}
    </details>
    <button>Guardar</button></section></form>` },
    respeto: { name: 'Filtro de groserías', info: () => on(c.respectEnabled !== false), html: () => `<form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="respeto"><section><h2>Filtro de groserías</h2>
    <p><small>Qué hace el bot cuando un cliente le escribe con insultos.</small></p>
    <label class="chk"><input type="checkbox" name="respectEnabled" ${c.respectEnabled !== false ? 'checked' : ''}> Pedir respeto cuando el cliente escribe groserías</label>
    <label>Mensaje para pedir respeto</label>
    <textarea name="respectMessage" rows="2">${esc(c.respectMessage || '')}</textarea>
    <label>Groserías extra (separadas por coma)</label>
    <input name="rudeWords" value="${esc((c.rudeWords || []).join(', '))}">
    <button>Guardar</button></section></form>` },
    persona: { name: 'Pasar a una persona', info: () => { const n = s.pausedList().length; return n ? n + (n === 1 ? ' chat en pausa' : ' chats en pausa') : on(c.handoffEnabled); }, html: () => `
  ${s.pausedList().length ? `<section><h2>Chats que atiendes tú</h2><p><small>El bot está callado en estos chats.</small></p>${s.pausedList().map(x => `<div class="card" style="margin:8px 0"><p><b>${x.who ? esc(showPhone(x.who)) : 'Cliente'}</b> · ${esc(x.why)}<br><small>${x.back ? `Si no le contestas, el bot regresa ${fmtTime(x.back)}` : `El bot regresa ${fmtTime(x.until)}`}</small></p>
    <form method="post" action="/s/${s.id}/pausas/${esc(x.group)}/quitar"><button class="ghost">Que vuelva el bot</button></form></div>`).join('')}</section>` : ''}
  <form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="persona"><section><h2>Pasar a una persona</h2>
    <label class="chk"><input type="checkbox" name="handoffEnabled" ${c.handoffEnabled ? 'checked' : ''}> Si el cliente pide hablar con alguien, avisarme y callar al bot en ese chat</label>
    <label class="chk"><input type="checkbox" name="handoffOnReply" ${c.handoffOnReply ? 'checked' : ''}> Si yo contesto desde mi celular, callar al bot en ese chat</label>
    <p><small>Para que el bot regrese antes, escribe <b>.bot</b> en ese chat. Si usas los mensajes automáticos de WhatsApp Business, apágalos: cuentan como si contestaras tú.</small></p>
    <label>Tu WhatsApp personal para recibir avisos (distinto al del bot)</label><input name="notifyNumber" inputmode="tel" value="${esc(c.notifyNumber)}" placeholder="998 123 4567">
    <p><small>Ahí te llegan los clientes que piden una persona, las citas, los pedidos y los avisos de tu renta.</small></p>
    <details class="more"><summary>Tiempos y mensajes</summary>
    <label>Si nadie le contesta, el bot regresa en (minutos; 0 = no regresa solo)</label><input name="handoffWaitMin" type="number" min="0" max="180" value="${esc(s.handoffWait)}">
    <label>Horas que se queda callado cuando contestas tú</label><input name="handoffHours" type="number" min="1" max="72" value="${esc(c.handoffHours)}">
    <label>Qué le dice al cliente</label><textarea name="handoffMessage" rows="2">${esc(c.handoffMessage)}</textarea>
    <label>Qué le dice cuando regresa</label><textarea name="handoffBackMessage" rows="3">${esc(c.handoffBackMessage)}</textarea>
    </details>
    <button>Guardar</button></section></form>` },
    agenda: { name: 'Citas y pedidos', info: () => { const n = s.bookings.filter(x => x.status === 'nuevo').length; return n ? n + ' por confirmar' : on(c.bookingEnabled); }, html: () => `
  <form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="agenda"><section><h2>Citas y pedidos</h2>
    <p><small>El bot pregunta los datos, los confirma con el cliente y te los deja aquí.</small></p>
    <label class="chk"><input type="checkbox" name="bookingEnabled" ${c.bookingEnabled ? 'checked' : ''}> Que el bot tome:</label>
    <select name="bookingMode">${Object.entries(agenda.MODES).map(([k, t]) => `<option value="${k}" ${c.bookingMode === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
    ${s.ownerPhone ? '' : `<p role="status">Para que te avise por WhatsApp, <a href="/s/${s.id}?ver=persona">pon tu número personal</a>.</p>`}
    ${c.autoReplyEnabled ? '' : `<p role="status">El bot está apagado. <a href="/s/${s.id}">Encenderlo</a>.</p>`}
    <button>Guardar</button></section></form>
  <section><h2>Recibidos (${s.bookings.length})</h2>${s.bookings.slice(0, 100).map(x => `<div class="card" style="margin:10px 0">
    <p><span class="badge ${x.status === 'nuevo' ? 'warn' : x.status === 'confirmado' ? 'ok' : 'off'}">${{ nuevo: 'Por confirmar', confirmado: 'Confirmado', cancelado: 'Cancelado' }[x.status] || ''}</span> <small>${x.type === 'cita' ? 'Cita' : 'Pedido'} · ${fmtTime(x.at)}</small></p>
    <div class="log">${esc(agenda.summary(x.type, x))}</div>
    ${x.phone ? `<p><a href="${esc(waLink(x.phone, ''))}" target="_blank" rel="noopener">Escribirle a ${esc(showPhone(x.phone))}</a></p>` : ''}
    ${x.status === 'nuevo' ? `<div class="row"><form method="post" action="/s/${s.id}/citas/${esc(x.id)}/confirmado"><button>Confirmar</button></form>
    <form method="post" action="/s/${s.id}/citas/${esc(x.id)}/cancelado" onsubmit="return confirm('¿Cancelar y avisarle al cliente?')"><button class="ghost">No se puede</button></form></div>` : ''}</div>`).join('') || '<p><small>Todavía no hay citas ni pedidos.</small></p>'}</section>` },
    catalogo: { name: 'Catálogo con fotos', info: () => s.catalog.length + (s.catalog.length === 1 ? ' producto' : ' productos'), html: () => `<section><h2>Agregar producto</h2>
    <form method="post" action="/s/${s.id}/catalogo"><label>Nombre</label><input name="name" maxlength="60" required placeholder="Pizza hawaiana">
    <label>Precio</label><input name="price" maxlength="40" placeholder="$180">
    <label>Descripción (opcional)</label><textarea name="desc" rows="2" maxlength="500"></textarea>
    <label>Foto (opcional)</label><input type="file" id="pf" accept="image/*"><input type="hidden" name="photo" id="pd"><small id="pi" aria-live="polite"></small>
    <button id="pb">Agregar</button></form></section>
  <section><h2>Tu catálogo (${s.catalog.length})</h2><p><small>Si preguntan por un producto, el bot manda su foto y precio. Si piden el catálogo, manda la lista.</small></p>
    ${s.catalog.map(p => `<div class="card prod">${p.file ? `<img src="/s/${s.id}/catalogo/${esc(p.id)}/foto" alt="${esc(p.name)}" loading="lazy">` : ''}<div><h3>${esc(p.name)}</h3><p>${esc(p.price)}</p>${p.desc ? `<p><small>${esc(p.desc)}</small></p>` : ''}
    <form method="post" action="/s/${s.id}/catalogo/${esc(p.id)}/borrar" onsubmit="return confirm('¿Borrar este producto?')"><button class="danger">Borrar</button></form></div></div>`).join('') || '<p><small>Todavía no hay productos.</small></p>'}</section>
  <script>(function(){var f=document.getElementById('pf'),d=document.getElementById('pd'),i=document.getElementById('pi'),b=document.getElementById('pb');
    f.addEventListener('change',function(){d.value='';var x=f.files[0];if(!x){i.textContent='';return;}i.textContent='Preparando foto…';b.disabled=true;
      var u=URL.createObjectURL(x),m=new Image();m.onload=function(){var k=Math.min(1,1280/Math.max(m.width,m.height)),c=document.createElement('canvas');c.width=Math.round(m.width*k);c.height=Math.round(m.height*k);
        var g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(m,0,0,c.width,c.height);d.value=c.toDataURL('image/jpeg',.82);URL.revokeObjectURL(u);i.textContent='Foto lista.';b.disabled=false;};
      m.onerror=function(){i.textContent='No se pudo leer esa foto. Prueba con otra.';f.value='';b.disabled=false;};m.src=u;});})();</script>` },
    resumen: { name: 'Resumen', info: () => s.totals(7).answered + ' mensajes contestados en 7 días', html: () => { const a = s.totals(7), m = s.totals(30); return `<section><h2>Cómo va tu bot</h2>
    <div class="tablewrap"><table><tr><th></th><th>7 días</th><th>30 días</th></tr>${[['Mensajes contestados', 'answered'], ['Notas de voz escuchadas', 'audio'], ['Contestados con IA', 'ai'], ['Preguntas que no supo', 'unknown'], ['Pasados a una persona', 'human'], ['Citas y pedidos', 'bookings']].map(([t, k]) => `<tr><td>${t}</td><td>${a[k]}</td><td>${m[k]}</td></tr>`).join('')}</table></div></section>
  <form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="resumen"><section><h2>Resumen semanal</h2>
    <label class="chk"><input type="checkbox" name="weeklyEnabled" ${c.weeklyEnabled ? 'checked' : ''}> Mandármelo por WhatsApp cada lunes</label>
    ${s.ownerPhone ? '' : `<p role="status">Para recibirlo, <a href="/s/${s.id}?ver=persona">pon tu número personal</a>.</p>`}<button>Guardar</button></section></form>`; } },
    grupos: { name: 'Elegir grupos', info: () => c.groupJids.length + (c.groupJids.length === 1 ? ' grupo elegido' : ' grupos elegidos'), html: () => `<form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="grupos"><section><h2>Elegir grupos</h2>
    <p><small>Marca los grupos donde este número enviará avisos y moderará.</small></p>
    <div class="grps">${groups}</div>
    <label class="chk"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Avisos y moderación activos</label>
    <label class="chk"><input type="checkbox" name="autoReplyGroups" ${c.autoReplyGroups ? 'checked' : ''}> Responder en los grupos marcados, solo cuando lo mencionen con @ o respondan a sus mensajes</label>
    <label>En grupos: respuesta corta cuando lo mencionan sin una pregunta clara</label>
    <input name="autoReplyGroupHint" value="${esc(c.autoReplyGroupHint)}">
    <button>Guardar</button></section></form>` },
    avisos: { name: 'Programar mensajes', info: () => [c.schedules.length ? c.schedules.length + ' programados' : '', c.enabled && c.groupJids.length && c.scheduledMessage ? 'repite cada ' + c.intervalMinutes + ' min' : ''].filter(Boolean).join(' · ') || 'Sin mensajes', html: () => `<section><h2>Programar por día y hora</h2>
    ${c.groupJids.length ? '' : `<p role="status">Primero <a href="/s/${s.id}?ver=grupos">elige tus grupos</a>.</p>`}
    ${c.enabled ? '' : `<p role="status">Los avisos están apagados. Se encienden en <a href="/s/${s.id}?ver=grupos">Elegir grupos</a>.</p>`}
    ${c.schedules.map(x => `<div class="card" style="margin:8px 0"><p><b>${x.date ? esc(x.date.split('-').reverse().join('/')) : x.days.length === 7 ? 'Todos los días' : x.days.map(d => DAYS[d]).join(', ')} · ${esc(x.time)}</b>${x.missed ? ` <span class="badge warn">No salió el ${esc(x.missed.split('-').reverse().join('/'))}</span>` : ''}</p><div class="log">${esc(x.text)}</div>
      <form method="post" action="/s/${s.id}/programados/${esc(x.id)}/borrar" style="margin-top:8px"><button class="ghost">Borrar</button></form></div>`).join('') || '<p><small>No hay mensajes programados.</small></p>'}
    <form method="post" action="/s/${s.id}/programados"><label>Mensaje</label><textarea name="text" rows="3" maxlength="4000" required></textarea>
    <label>Hora (de Cancún)</label><input name="time" type="time" required>
    <label>¿Cuándo?</label><select name="kind" id="sk"><option value="semana">Cada semana</option><option value="fecha">Una sola vez</option></select>
    <div id="sd" class="days">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label class="chk"><input type="checkbox" name="days" value="${d}"> ${DAYS[d]}</label>`).join('')}</div>
    <div id="sf"><label>Fecha (solo si es una vez)</label><input name="date" type="date" min="${localNow().day}"></div><button>Programar</button></form>
    <p><small>Se manda a todos tus grupos elegidos.</small></p>
    <script>(function(){var k=document.getElementById('sk');function r(){var u=k.value==='fecha';document.getElementById('sf').hidden=!u;document.getElementById('sd').hidden=u;}k.addEventListener('change',r);r();})();</script></section>
  <form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="avisos"><section><h2>Repetir cada cierto tiempo</h2>
    <p><small>El mismo mensaje se repite en tus grupos cada cierto tiempo. Déjalo vacío para no enviar nada.</small></p>
    ${c.groupJids.length ? '' : `<p role="status">Primero <a href="/s/${s.id}?ver=grupos">elige tus grupos</a>.</p>`}
    ${c.enabled ? '' : `<p role="status">Los avisos y la moderación están apagados. Se encienden en <a href="/s/${s.id}?ver=grupos">Elegir grupos</a>.</p>`}
    <label>Intervalo de avisos (minutos)</label><input name="intervalMinutes" type="number" min="1" value="${c.intervalMinutes}">
    <label>Mensaje automático</label><textarea name="scheduledMessage" rows="3">${esc(c.scheduledMessage)}</textarea>
    <button>Guardar</button></section></form>` },
    moderacion: { name: 'Moderación', info: () => c.enabled && c.groupJids.length ? 'Activada' : 'Apagada', html: () => `<form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="moderacion"><section><h2>Moderación</h2>
    <p><small>El bot borra el mensaje, advierte y, si insisten, expulsa. Necesita ser administrador del grupo.</small></p>
    ${c.groupJids.length ? '' : `<p role="status">Primero <a href="/s/${s.id}?ver=grupos">elige tus grupos</a>.</p>`}
    ${c.enabled ? '' : `<p role="status">Los avisos y la moderación están apagados. Se encienden en <a href="/s/${s.id}?ver=grupos">Elegir grupos</a>.</p>`}
    <label>Palabras prohibidas (separadas por coma)</label><input name="blockedWords" value="${esc(c.blockedWords.join(', '))}">
    <label class="chk"><input type="checkbox" name="blockLinks" ${c.blockLinks ? 'checked' : ''}> Bloquear enlaces</label>
    <label>Máximo de mensajes por ventana</label><input name="maxMessagesPerWindow" type="number" min="2" value="${c.maxMessagesPerWindow}">
    <label>Ventana en segundos</label><input name="windowSeconds" type="number" min="1" value="${c.windowSeconds}">
    <label>Advertencias antes de expulsar</label><input name="warningsBeforeKick" type="number" min="0" value="${c.warningsBeforeKick}">
    <label>Números protegidos (con código de país, separados por coma)</label><input name="adminNumbers" value="${esc(c.adminNumbers.join(', '))}">
    <label>Mensaje de expulsión (usa {nombre}, {numero}, {id}, {alias}, {motivo})</label>
    <textarea name="kickMessage" rows="6">${esc(c.kickMessage)}</textarea>
    ${A ? `<label class="chk"><input type="checkbox" name="binCommandEnabled" ${c.binCommandEnabled ? 'checked' : ''}> Comando .bin activo (ej. “.bin 457173”: banco, marca, tipo y país)</label>` : ''}
    <button>Guardar</button></section></form>` },
    contactos: { name: 'Mensaje a contactos', info: () => bActive ? bStatus + ' ' + b.sent + ' de ' + b.total : bStatus, html: () => `<section><h2>Mensaje a contactos</h2>
    <p>Estado: <b>${bStatus}</b> · Enviados: ${b.sent} de ${b.total} · Pendientes: ${b.queue.length} · Sin WhatsApp: ${b.notOnWhatsApp} · Dados de baja: ${b.optedOut || 0} · Fallidos: ${b.failed} · Hoy: ${b.sentToday}/${c.broadcastDailyLimit}</p>
    ${b.lastError ? `<p><small>Último error: ${esc(b.lastError)}</small></p>` : ''}
    ${b.media ? `<p><small>Adjunto: ${esc(b.media.name)}</small></p>` : ''}
    ${b.status === 'running' ? `<form method="post" action="/s/${s.id}/broadcast/paused" class="inline"><button>Pausar</button></form>` : ''}
    ${b.status === 'paused' ? `<form method="post" action="/s/${s.id}/broadcast/running" class="inline"><button>Continuar</button></form>` : ''}
    ${bActive ? `<form method="post" action="/s/${s.id}/broadcast/cancelled" class="inline" onsubmit="return confirm('¿Cancelar el envío?')"><button class="danger">Cancelar</button></form>` : `
    <form method="post" action="/s/${s.id}/broadcast/start">
      <label>Archivo de contactos (.vcf o .csv) — opcional</label><input type="file" id="cfile" accept=".vcf,.csv,.txt,text/vcard,text/csv">
      <label>Contactos (uno por línea; “Nombre | +52 998 123 4567” o solo el número)</label>
      <textarea name="contacts" id="ctext" rows="5" placeholder="+52 998 123 4567&#10;Ana | +1 305 555 0123"></textarea>
      <small id="ccount"></small>
      <label>Código de país para números de 10 dígitos sin +</label><input name="defaultCountryCode" value="${esc(c.defaultCountryCode)}" inputmode="numeric">
      <label>Mensaje ({nombre} = nombre del contacto)</label><textarea name="broadcastMessage" rows="4">${esc(c.broadcastMessage)}</textarea>
      <p><small>Al final se agrega: “Si ya no quieres recibir mensajes, responde BAJA”. A quien la pida no se le vuelve a enviar${s.optOuts.size ? ' (ya hay bajas registradas)' : ''}.</small></p>
      <label>Enlace (opcional, se agrega al final del mensaje)</label><input name="broadcastLink" type="url" placeholder="https://...">
      <label>Foto, video o archivo (opcional, máximo 15 MB)</label><input type="file" id="mfile">
      <input type="hidden" name="mediaName" id="mname"><input type="hidden" name="mediaType" id="mtype"><input type="hidden" name="mediaData" id="mdata">
      <small id="minfo"></small>
      <label>Máximo por día</label><input name="broadcastDailyLimit" type="number" min="1" value="${c.broadcastDailyLimit}">
      <label>Pausa entre mensajes (segundos): mínimo y máximo</label>
      <div class="row"><input name="broadcastMinDelaySec" type="number" min="5" value="${c.broadcastMinDelaySec}"><input name="broadcastMaxDelaySec" type="number" min="5" value="${c.broadcastMaxDelaySec}"></div>
      <button onclick="return confirm('¿Empezar el envío?')">Empezar envío</button>
    </form>
    <script>
    (function(){
      var mf=document.getElementById('mfile');
      if(!mf)return;
      mf.addEventListener('change',function(){
        var file=mf.files[0],info=document.getElementById('minfo');
        document.getElementById('mdata').value='';
        if(!file){info.textContent='';return;}
        if(file.size>15*1024*1024){alert('El archivo pesa más de 15 MB. Elige uno más ligero.');mf.value='';info.textContent='';return;}
        info.textContent='Cargando...';
        var r=new FileReader();
        r.onload=function(){
          document.getElementById('mdata').value=String(r.result);
          document.getElementById('mname').value=file.name;
          document.getElementById('mtype').value=file.type||'';
          info.textContent='Listo: '+file.name;
        };
        r.readAsDataURL(file);
      });
    })();
    </script>
    <script>
    (function(){
      var f=document.getElementById('cfile'),t=document.getElementById('ctext'),c=document.getElementById('ccount');
      function count(){var n=(t.value.match(/(?:\\+|00)?\\d[\\d\\s().\\-]{6,}\\d/g)||[]).length;c.textContent=n?('≈ '+n+' números detectados'):'';}
      t.addEventListener('input',count);
      f.addEventListener('change',function(){var file=f.files[0];if(!file)return;var r=new FileReader();r.onload=function(){
        var s=String(r.result);
        if(/BEGIN:VCARD/i.test(s)){var out=[];s.split(/BEGIN:VCARD/i).slice(1).forEach(function(card){var ls=card.replace(/\\r?\\n[ \\t]/g,'').split(/\\r?\\n/);
          var fn=ls.filter(function(l){return /^FN[:;]/i.test(l)})[0];var name=fn?fn.slice(fn.indexOf(':')+1).trim().replace(/[|]/g,' '):'';
          ls.forEach(function(l){if(/^(item\\d+\\.)?TEL[:;]/i.test(l))out.push((name?name+' | ':'')+l.slice(l.lastIndexOf(':')+1).trim());});});
          s=out.join('\\n');}
        t.value=(t.value?t.value+'\\n':'')+s;count();};r.readAsText(file);});
    })();
    </script>`}
  </section>` },
    historial: { name: 'Conversaciones', info: () => 'Qué preguntan y qué contesta el bot', html: () => `<section><h2>Registro de mensajes</h2>
    <p><small>Lo que te preguntan los clientes y lo que contestó el bot. Útil para ver qué conviene responder mejor.</small></p>
    ${(s.msgLog && s.msgLog.length)
      ? `<div class="log">${esc(s.msgLog.slice(0, 40).map(x => '[' + new Date(x.at).toLocaleString('es-MX', { timeZone: 'America/Cancun', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '] +' + x.who + '\n❓ ' + x.q + '\n💬 ' + x.a).join('\n\n──────────\n\n'))}</div>
    <form method="post" action="/s/${s.id}/mensajes/clear" onsubmit="return confirm('¿Vaciar el registro de mensajes de este número?')" style="margin-top:12px"><button class="ghost">Vaciar registro</button></form>`
      : '<p><small>Todavía no hay mensajes registrados. Aparecerán aquí cuando el bot empiece a responder.</small></p>'}
  </section>
  <section><h2>Actividad reciente</h2><div class="log">${esc(s.logs.join('\n')) || 'Sin actividad todavía.'}</div></section>` },
    conexion: { name: 'Conexión', info: () => s.connection, html: () => `<section><h2>Conexión</h2>${conn}
    ${s.isConnected || s.needsRelink || s.registered ? `    <form method="post" action="/s/${s.id}/reset" onsubmit="return confirm('¿Desvincular este número y conectar otro? Se conservan grupos, reglas y la renta.')" style="margin-top:12px"><button class="warnb">Desvincular y conectar otro número</button></form>
    <p><small>Úsalo si banean el número o cambias de eSIM. Luego agrega el número nuevo a los grupos y hazlo administrador.</small></p>` : ''}
  </section>` },
    perfil: { name: 'Descripción del perfil', info: () => c.profileStatus || 'Sin descripción', html: () => `<section><h2>Descripción del perfil</h2>
    <form method="post" action="/s/${s.id}/profile"><label>“Info” del número (máx. 139 caracteres)</label>
    <input name="profileStatus" maxlength="139" value="${esc(c.profileStatus)}"><button>Guardar y aplicar</button></form>
  </section>` },
    renta: { name: 'Renta', info: () => c.expiresAt ? 'Vence: ' + fmtDate(c.expiresAt) : 'Sin vencimiento', html: () => `<section><h2>Renta</h2>
    ${isTrial(s) ? `<p role="status">🎁 Está en prueba gratis.${A ? ' Cuando te pague, toca +30 días y ya cuenta como venta.' : ''}</p>` : ''}<p>Vence: <b>${fmtDate(c.expiresAt)}</b>${s.daysLeft !== null ? ` (${s.daysLeft > 0 ? 'faltan ' + s.daysLeft + ' días' : 'vencido'})` : ''}</p>
    ${!A ? '<p><small>Para renovar o pausar este número, contacta al administrador.</small></p>' + (pagos.link() ? payButton() + `<p><a href="/ayuda?numero=${s.id}&tipo=renta">¿Ya pagaste? Avísanos para renovar</a></p>` : '') : `
    <form method="post" action="/s/${s.id}/extend" class="inline"><input type="hidden" name="days" value="30"><button>+30 días</button></form>
    <form method="post" action="/s/${s.id}/extend" class="inline"><input type="hidden" name="days" value="7"><button class="ghost">+7 días</button></form>
    <form method="post" action="/s/${s.id}/toggle" class="inline"><button class="ghost">${c.active ? 'Pausar número' : 'Reactivar número'}</button></form>
    <form method="post" action="/s/${s.id}/rental">
      <label>Nombre</label><input name="name" value="${esc(c.name)}">
      <label>Cliente</label><input name="client" value="${esc(c.client)}">
      <label>Usuario que lo puede ver y configurar</label><select name="owner" style="${selectStyle}">${ownerOptions(c.owner || '')}</select>
      <label>Fecha de vencimiento (vacío = sin vencimiento)</label><input name="expiresAt" type="date" value="${toInputDate(c.expiresAt)}">
      <label>Notas</label><textarea name="notes" rows="2">${esc(c.notes)}</textarea>
      <button>Guardar renta</button>
    </form>`}
  </section>` },
    ayuda: { name: 'Pedir ayuda', info: () => 'Escríbenos directo', href: `/ayuda?numero=${s.id}` },
    avanzado: { name: 'Opciones avanzadas', info: () => 'Conocimiento y Telegram', html: () => `<form method="post" action="/s/${s.id}/save"><input type="hidden" name="seccion" value="avanzado"><section><h2>Opciones avanzadas</h2>
    <p><small>Solo tú (admin) ves esta parte.</small></p>
    <h3>Conocimiento</h3>
    <label>Archivo de conocimiento propio (opcional) — aísla la info de este número</label>
    <input name="knowledgeFile" value="${esc(c.knowledgeFile || '')}" placeholder="ej. kb-dental.txt">
    <label>Si no tiene archivo propio, ¿usa tu conocimiento general (conocimiento.txt)?</label>
    <select name="useGeneralKnowledge">${[['auto', 'Automático: solo mis números, no los de clientes'], ['si', 'Sí, usarlo'], ['no', 'No, solo sus respuestas propias']].map(([v, t]) => `<option value="${v}" ${(c.useGeneralKnowledge || 'auto') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <p><small>Ahora mismo: <b>${c.knowledgeFile ? 'usa su archivo propio' : s.usesGeneral && isOfficial(s) ? 'habla del bot y las eSIM (kb-bot.txt) y usa las preguntas generales de Absolute IA' : s.usesGeneral ? 'usa el conocimiento general' : 'solo sus respuestas propias'}</b>.</small></p>
    <details class="more"><summary>Telegram: pasar mensajes de un canal a un grupo</summary>
    <p><small>Reenvía a un grupo de WhatsApp los mensajes que llegan a tu canal de Telegram.</small></p>
    <label>Grupo de WhatsApp donde se reenvían</label>
    <select name="telegramGroupJid" style="${selectStyle}">
      <option value="">— Ninguno —</option>
      ${s.groupList.map(g => `<option value="${esc(g.id)}" ${c.telegramGroupJid === g.id ? 'selected' : ''}>${esc(g.subject)}</option>`).join('')}
    </select>
    <label class="chk"><input type="checkbox" name="telegramBridgeEnabled" ${c.telegramBridgeEnabled ? 'checked' : ''}> Reenviar los mensajes de Telegram a ese grupo</label>
    </details><details class="more"><summary>Telegram: consultar a un bot</summary>
    <label><input type="checkbox" name="tgBridgeEnabled" ${c.tgBridgeEnabled ? 'checked' : ''}> Puente de Telegram: mandar el mensaje a un bot de Telegram y responder con lo que conteste</label>
    <label>Bot de Telegram destino (usuario, ej. @mibot)</label>
    <input name="tgBot" value="${esc(c.tgBot || '')}" placeholder="@mibot">
    <label>Qué mandarle al bot ({texto} = el mensaje del cliente)</label>
    <input name="tgCommand" value="${esc(c.tgCommand || '{texto}')}" placeholder="{texto}  o  /comando {texto}">
    <label>Frase fija del resultado final (opcional, ej. CONSULTA COMPLETADA)</label>
    <input name="tgDoneText" value="${esc(c.tgDoneText || '')}" placeholder="vacío = detectar solo">
    <label>Palabras de espera del bot (opcional, separadas por coma; vacío = las de siempre)</label>
    <input name="tgWaitWords" value="${esc(c.tgWaitWords || '')}" placeholder="procesando, iniciando, consultando">
    <p><small>Requiere haber iniciado sesión de Telegram en <a href="/?ver=telegram">Telegram</a>.</small></p>
    </details>
    <button>Guardar</button></section></form>` },
    eliminar: { name: 'Eliminar número', info: () => 'Borrarlo del bot', html: () => `<section><h2>Eliminar número</h2>
    <p><small>Desvincula el número y borra su configuración del bot. No se puede deshacer.</small></p>
    <form method="post" action="/s/${s.id}/delete" onsubmit="return confirm('¿Eliminar ${esc(s.label).replace(/'/g, '')} del bot? No se puede deshacer.')"><button class="danger">Eliminar número</button></form>
  </section>` },
  };
  // Arriba va lo de todos los días; lo demás queda en grupos cerrados para no enseñar todo junto.
  const waitingPerson = s.pausedList().length;
  const MAIN = [...(c.profile ? [] : ['configurar']), ...(waitingPerson ? ['persona'] : []), ...(s.pending.length ? ['pendientes'] : []), 'conocimiento', 'agenda', 'historial', 'conexion'];
  const GROUPS = [
    ['respuestas', 'Cómo contesta', 'Datos del negocio, saludo y tono', ['configurar', 'respuestas', 'persona', 'respeto', 'pendientes']],
    ['catalogo', 'Ventas', 'Catálogo, mensajes a contactos y resumen', ['catalogo', 'contactos', 'resumen']],
    ['grupos', 'Grupos de WhatsApp', 'Mensajes programados y moderación', ['grupos', 'avisos', 'moderacion']],
    ['avanzado', 'Ajustes del número', A ? 'Perfil, renta y opciones avanzadas' : 'Perfil, renta y ayuda', ['perfil', 'renta', ...(A ? ['avanzado', 'eliminar'] : ['ayuda'])]]
  ];
  const allowed = new Set([...MAIN, ...GROUPS.flatMap(g => g[3])]);
  const ver = String(req.query.ver || '');
  const view = allowed.has(ver) && Object.hasOwn(VIEWS, ver) && VIEWS[ver].html ? VIEWS[ver] : null;
  if (inStock(s) && ver && !['renta', 'eliminar'].includes(ver)) return res.redirect('/s/' + s.id);
  if (view) return res.send(page(view.name + ' · ' + s.label, `${topBar(req)}
  <a class="back" href="/s/${s.id}">${backIcon}Menú de ${esc(s.label)}</a>
  ${req.query.ok ? '<p role="status">✅ Guardado.</p>' : ''}${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  ${view.html()}`, ver === 'conexion' && waiting ? 20 : 0));
  const tile = k => { const v = VIEWS[k]; const n = k === 'pendientes' ? s.pending.length : k === 'agenda' ? s.bookings.filter(x => x.status === 'nuevo').length : 0; return tileLink(v.href || `/s/${s.id}?ver=${k}`, k, v.name, v.info(), n); };
  // Número oficial: el que atiende al público. Al elegirlo, los otros números del admin dejan de contestar.
  const officialBox = !A || c.owner || c.activation ? '' : isOfficial(s) ? '<p class="pill official">' + icon('corona') + 'Número oficial</p>'
    : s.isConnected ? `<form method="post" action="/s/${s.id}/oficial" onsubmit="return confirm('¿Que este sea el número oficial? Se enciende aquí y tus otros números dejan de contestar solos.')"><button class="ghost official">Hacerlo el número oficial</button></form>` : '';
  const tiles = (keys, label) => `<nav class="tiles" aria-label="${label}">${keys.map(tile).join('')}</nav>`;
  const power = `<form method="post" action="/s/${s.id}/encender" class="power ${c.autoReplyEnabled ? 'on' : ''}"><div><b>${c.autoReplyEnabled ? 'Bot encendido' : 'Bot apagado'}</b><small>${!c.autoReplyEnabled ? 'No le contesta a nadie' : s.isConnected && s.rentalOk ? 'Les contesta a tus clientes' : 'Contestará cuando el número esté listo'}</small></div><input type="hidden" name="on" value="${c.autoReplyEnabled ? '' : '1'}"><button class="${c.autoReplyEnabled ? 'ghost' : ''}">${c.autoReplyEnabled ? 'Apagar' : 'Encender'}</button></form>`;
  const menu = inStock(s) ? tiles(['renta', 'eliminar'], 'Este número')
    : officialBox + power + tiles(MAIN, 'Lo principal') + `<h2 class="mt">Más opciones</h2>` + GROUPS.map(([ic, t, d, keys]) => { const rest = keys.filter(k => !MAIN.includes(k)); return `<details class="group"><summary><span class="ic">${icon(ic)}</span><span class="tx"><b>${t}</b><small>${d}</small></span>${chevron}</summary>${tiles(rest, t)}</details>`; }).join('');
  res.send(page(s.label, `${topBar(req)}
  <a class="back" href="/">${backIcon}${A ? 'Todos los números' : 'Mis números'}</a>
  <div class="line-head">${signal(lineState(s)[0])}<div><h1>${esc(s.label)}</h1>${connBadge(s)}${rentalBadge(s)}</div></div>
  ${req.query.bienvenida ? `<p role="status">🎉 ¡Listo! Tu número quedó activado${c.expiresAt ? ' hasta el <b>' + fmtDate(c.expiresAt) + '</b>' : ''}. Sigue estos dos pasos: <a href="/s/${s.id}?ver=conexion">1. Vincula tu WhatsApp</a> y <a href="/s/${s.id}/configurar">2. Configura tu bot</a>.</p>`
    : !inStock(s) && !s.isConnected ? `<div class="alert"><div><b>Este bot no está contestando</b><small>Falta vincularlo a WhatsApp</small></div><a class="btn" href="/s/${s.id}?ver=conexion">Conectar</a></div>` : ''}
  ${inStock(s) ? `<p role="status">📦 En inventario: código <b>${esc(c.activation.code)}</b>. Se conecta cuando el cliente lo active.</p>` : ''}
  ${!s.rentalOk ? `<p role="status">⏸️ Este número está ${c.active ? 'vencido' : 'pausado'}: no contesta, no envía avisos, no modera y no manda mensajes a contactos. Sigue conectado para que al renovar funcione al instante.</p>` : ''}
  ${A || inStock(s) ? '' : payButton()}
  ${menu}`));
});
app.post('/s/:id/oficial', adminOnly, (req, res) => {
  const s = get(req, res); if (!s) return;
  if (s.config.owner || s.config.activation || !s.isConnected) return res.redirect('/s/' + s.id);
  for (const o of sessions.values()) {
    if (o === s || o.config.owner || o.config.activation || !(o.config.official || o.config.autoReplyEnabled)) continue;
    delete o.config.official; o.config.autoReplyEnabled = false; o.save(); o.log('Bot apagado: ahora el número oficial es ' + s.label + '.');
  }
  Object.assign(s.config, { official: true, autoReplyEnabled: true, useGeneralKnowledge: 'si' }); s.save();
  s.log('Ahora es el número oficial.');
  res.redirect('/s/' + s.id);
});
// Prender o apagar las respuestas del bot sin tocar nada más.
app.post('/s/:id/encender', (req, res) => {
  const s = get(req, res); if (!s) return;
  if (!inStock(s)) { s.config.autoReplyEnabled = req.body.on === '1'; s.save(); s.log(s.config.autoReplyEnabled ? 'Bot encendido.' : 'Bot apagado.'); }
  res.redirect('/s/' + s.id);
});

app.post('/s/:id/connect', (req, res) => { const s = get(req, res); if (!s) return; if (inStock(s)) return res.redirect('/s/' + s.id); s.pairError = ''; if (!s.paired && !s.needsRelink && (s.pairing || !s.sock)) s.freshConnect(false).catch(e => s.log('Error al iniciar: ' + e.message)); else { s.stopped = false; s.retries = 0; s.connect(); } setTimeout(() => res.redirect('/s/' + s.id + '?ver=conexion' + (req.body.modo === 'qr' ? '&modo=qr' : '')), 2500); });
// En México hay cuentas registradas como 52 y otras como 521. El código solo sirve con la forma exacta,
// así que se le pregunta a WhatsApp desde un número tuyo ya conectado; si no hay, cada intento prueba una.
async function waNumber(phone, s) {
  if (!/^521?\d{10}$/.test(phone)) return { phone };
  const last = phone.slice(-10), helper = [...sessions.values()].find(x => x !== s && x.isConnected && !x.config.owner);
  if (helper) {
    try {
      const [r] = await helper.sock.onWhatsApp('52' + last);
      if (r?.exists) { const n = digits(String(r.jid).split('@')[0].split(':')[0]); return { phone: /@s\.whatsapp\.net$/.test(r.jid) && n.slice(-10) === last ? n : '52' + last }; }
      const [r2] = await helper.sock.onWhatsApp('521' + last);
      if (!r2?.exists) return { missing: true };
      return { phone: '521' + last };
    } catch {}
  }
  const first = s.pairTry?.last !== last || Date.now() - s.pairTry.at > 15 * 60000;
  const use = first ? '52' : s.pairTry.use === '52' ? '521' : '52';
  s.pairTry = { last, use, at: Date.now() };
  return { phone: use + last };
}
app.post('/s/:id/pairing', async (req, res) => {
  const s = get(req, res); if (!s) return;
  if (inStock(s)) return res.redirect('/s/' + s.id + '?ver=conexion');
  let phone = digits(req.body.phone); if (phone.length === 10) phone = '52' + phone;
  if (!/^\d{8,15}$/.test(phone)) { s.pairError = 'Ese número no parece válido. Usa 52 y los 10 dígitos.'; s.log('Número inválido para el código: usa de 8 a 15 dígitos con código de país.'); return res.redirect('/s/' + s.id + '?ver=conexion'); }
  try {
    const real = await waNumber(phone, s);
    if (real.missing) throw new Error('Ese número no tiene WhatsApp activo. Actívalo primero en el teléfono y vuelve a intentar.');
    await s.requestPairingCode(real.phone); s.log('Código de vinculación generado.');
  } catch (e) { s.pairError = e.message; s.log('No se pudo generar el código: ' + e.message); }
  res.redirect('/s/' + s.id + '?ver=conexion');
});
app.post('/s/:id/reset', async (req, res) => { const s = get(req, res); if (!s) return; await s.resetSession(); setTimeout(() => res.redirect('/s/' + s.id + '?ver=conexion'), 2000); });

// Cada pantalla guarda SOLO sus campos: lo que no está en el formulario no se toca.
const SAVERS = {
  persona(c, b) {
    c.handoffEnabled = b.handoffEnabled === 'on';
    c.handoffOnReply = b.handoffOnReply === 'on';
    c.handoffHours = Math.min(72, Math.max(1, Number(b.handoffHours) || 3));
    if (b.handoffWaitMin !== undefined) { const w = Number(b.handoffWaitMin); c.handoffWaitMin = String(b.handoffWaitMin).trim() && Number.isFinite(w) ? Math.min(180, Math.max(0, Math.round(w))) : 15; }
    c.handoffMessage = String(b.handoffMessage || '').trim().slice(0, 1000);
    if (b.handoffBackMessage !== undefined) c.handoffBackMessage = String(b.handoffBackMessage).trim().slice(0, 1000);
    c.notifyNumber = digits(b.notifyNumber).slice(0, 15);
  },
  agenda(c, b) {
    c.bookingEnabled = b.bookingEnabled === 'on';
    if (Object.hasOwn(agenda.MODES, b.bookingMode)) c.bookingMode = b.bookingMode;
  },
  resumen(c, b) { c.weeklyEnabled = b.weeklyEnabled === 'on'; },
  grupos(c, b) {
    c.groupJids = [].concat(b.groupJids || []).map(String).filter(id => id.endsWith('@g.us'));
    c.enabled = b.enabled === 'on';
    c.autoReplyGroups = b.autoReplyGroups === 'on';
    c.autoReplyGroupHint = String(b.autoReplyGroupHint || '');
  },
  avisos(c, b) {
    c.intervalMinutes = Math.max(1, Number(b.intervalMinutes) || 60);
    c.scheduledMessage = String(b.scheduledMessage || '').trim();
  },
  moderacion(c, b, isAdmin) {
    c.blockedWords = String(b.blockedWords || '').split(',').map(x => x.trim()).filter(Boolean);
    c.blockLinks = b.blockLinks === 'on';
    c.maxMessagesPerWindow = Math.max(2, Number(b.maxMessagesPerWindow) || 6);
    c.windowSeconds = Math.max(1, Number(b.windowSeconds) || 10);
    c.warningsBeforeKick = Math.max(0, Number(b.warningsBeforeKick) || 0);
    c.adminNumbers = String(b.adminNumbers || '').split(',').map(x => digits(x)).filter(Boolean);
    c.kickMessage = String(b.kickMessage || '');
    if (isAdmin) c.binCommandEnabled = b.binCommandEnabled === 'on';
  },
  respuestas(c, b, isAdmin) {
    c.autoReplyEnabled = b.autoReplyEnabled === 'on';
    c.autoReplyWelcome = String(b.autoReplyWelcome || '');
    if (b.ownerWelcome !== undefined) c.ownerWelcome = String(b.ownerWelcome);
    c.autoReplyFallback = String(b.autoReplyFallback || '');
    c.autoReplyMedia = String(b.autoReplyMedia || '');
    c.autoReplyCooldownMin = Math.max(0, Number(b.autoReplyCooldownMin) || 0);
    c.aiPrompt = String(b.aiPrompt || '').trim().slice(0, 2000);
    c.audioEnabled = b.audioEnabled === 'on';
    if (isAdmin && b.audioPerDay !== undefined) c.audioPerDay = Math.min(1000, Math.max(0, Math.floor(Number(b.audioPerDay) || 0)));   // lo paga el admin
  },
  respeto(c, b) {
    c.respectEnabled = b.respectEnabled === 'on';
    c.respectMessage = String(b.respectMessage || '');
    c.rudeWords = String(b.rudeWords || '').split(',').map(x => x.trim()).filter(Boolean);
  },
  avanzado(c, b) {
    c.telegramBridgeEnabled = b.telegramBridgeEnabled === 'on';
    c.telegramGroupJid = String(b.telegramGroupJid || '').endsWith('@g.us') ? String(b.telegramGroupJid) : '';
    c.knowledgeFile = String(b.knowledgeFile || '').trim();
    if (['auto', 'si', 'no'].includes(b.useGeneralKnowledge)) c.useGeneralKnowledge = b.useGeneralKnowledge;
    c.tgBridgeEnabled = b.tgBridgeEnabled === 'on';
    c.tgBot = String(b.tgBot || '').trim();
    c.tgCommand = String(b.tgCommand || '{texto}').trim() || '{texto}';
    c.tgDoneText = String(b.tgDoneText || '').trim();
    c.tgWaitWords = String(b.tgWaitWords || '').trim();
  }
};
app.post('/s/:id/save', (req, res) => {
  const s = get(req, res); if (!s) return;
  const sec = String(req.body.seccion || '');
  if (!Object.hasOwn(SAVERS, sec)) return res.redirect('/s/' + s.id);
  if (sec === 'avanzado' && !req.isAdmin) return res.status(403).send('Solo el administrador puede hacer esto.');
  SAVERS[sec](s.config, req.body, req.isAdmin);
  s.save(); s.log('Configuración guardada (' + sec + ').');
  res.redirect(`/s/${s.id}?ver=${sec}&ok=1`);
});

const backTo = (res, s, ver, msg) => res.redirect(`/s/${s.id}?ver=${ver}&msg=` + encodeURIComponent(msg));
app.post('/s/:id/pausas/:g/quitar', (req, res) => { const s = get(req, res); if (!s) return; s.resumeChat(v => v.group === req.params.g); backTo(res, s, 'persona', 'El bot ya contesta en ese chat.'); });
app.post('/s/:id/citas/:cid/:estado', async (req, res) => { const s = get(req, res); if (!s) return; backTo(res, s, 'agenda', await s.setBooking(req.params.cid, req.params.estado)); });
app.post('/s/:id/catalogo', (req, res) => { const s = get(req, res); if (!s) return; const r = s.addProduct(req.body); backTo(res, s, 'catalogo', r.error || 'Producto agregado.'); });
app.post('/s/:id/catalogo/:pid/borrar', (req, res) => { const s = get(req, res); if (!s) return; s.removeProduct(req.params.pid); backTo(res, s, 'catalogo', 'Producto borrado.'); });
app.get('/s/:id/catalogo/:pid/foto', (req, res) => {
  const s = get(req, res); if (!s) return;
  const file = s.photoPath(s.catalog.find(p => p.id === req.params.pid));
  if (!file || !fs.existsSync(file)) return res.status(404).send('Sin foto');
  res.setHeader('Content-Type', { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[path.extname(file)] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(fs.readFileSync(file));
});
app.post('/s/:id/programados', (req, res) => { const s = get(req, res); if (!s) return; backTo(res, s, 'avisos', s.addSchedule(req.body) || 'Mensaje programado.'); });
app.post('/s/:id/programados/:mid/borrar', (req, res) => { const s = get(req, res); if (!s) return; s.removeSchedule(req.params.mid); backTo(res, s, 'avisos', 'Mensaje borrado.'); });

app.post('/s/:id/rental', adminOnly, (req, res) => {
  const s = get(req, res); if (!s) return;
  const c = s.config;
  c.name = String(req.body.name || '').trim().slice(0, 40) || c.name;
  c.client = String(req.body.client || '').trim().slice(0, 60);
  c.notes = String(req.body.notes || '').trim().slice(0, 300);
  c.owner = cleanOwner(req.body.owner);
  c.expiresAt = fromInputDate(req.body.expiresAt);
  if (!s.expired) c.expiredNotified = false;
  if (!c.expiresAt || s.daysLeft >= 28) endTrial(s);
  s.save(); s.log(`Renta actualizada. Vence: ${fmtDate(c.expiresAt)}.`);
  res.redirect('/s/' + s.id + '?ver=renta');
});
app.post('/s/:id/extend', adminOnly, (req, res) => {
  const s = get(req, res); if (!s) return;
  s.extend(Math.max(1, Math.min(366, Number(req.body.days) || 30)));
  s.config.expiredNotified = false; if (Number(req.body.days) >= 28) endTrial(s); s.save();
  res.redirect('/s/' + s.id + '?ver=renta');
});
app.post('/s/:id/toggle', adminOnly, (req, res) => {
  const s = get(req, res); if (!s) return;
  s.config.active = !s.config.active; s.save();
  s.log(s.config.active ? 'Número reactivado.' : 'Número pausado manualmente.');
  if (s.config.active) s.runBroadcast();
  res.redirect('/s/' + s.id + '?ver=renta');
});

app.post('/s/:id/broadcast/start', (req, res) => {
  const s = get(req, res); if (!s) return;
  const c = s.config, b = req.body;
  c.defaultCountryCode = digits(b.defaultCountryCode) || '52';
  c.broadcastMessage = String(b.broadcastMessage || '').trim() || c.broadcastMessage;
  c.broadcastDailyLimit = Math.max(1, Number(b.broadcastDailyLimit) || 30);
  c.broadcastMinDelaySec = Math.max(5, Number(b.broadcastMinDelaySec) || 60);
  c.broadcastMaxDelaySec = Math.max(c.broadcastMinDelaySec, Number(b.broadcastMaxDelaySec) || 120);
  s.save();
  let media = null;
  const raw = String(b.mediaData || '');
  const comma = raw.indexOf(',');
  if (raw.startsWith('data:') && comma > 0) {
    try {
      const buf = Buffer.from(raw.slice(comma + 1), 'base64');
      const name = path.basename(String(b.mediaName || 'archivo')).replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'archivo';
      const mimetype = String(b.mediaType || 'application/octet-stream');
      const kind = /^image\/(jpeg|png|webp)$/i.test(mimetype) ? 'image' : /^video\//i.test(mimetype) ? 'video' : 'document';
      const file = path.join(s.dir, 'broadcast-media.bin');
      fs.writeFileSync(file, buf);
      media = { file, name, mimetype, kind };
    } catch (e) { s.log('No se pudo guardar el archivo adjunto: ' + e.message); }
  }
  const r = s.startBroadcast(b.contacts, { link: String(b.broadcastLink || '').trim(), media });
  if (r?.error) s.log('No se inició el envío: ' + r.error);
  res.redirect('/s/' + s.id + '?ver=contactos');
});
app.post('/s/:id/broadcast/:status', (req, res) => {
  const s = get(req, res); if (!s) return;
  if (['paused', 'running', 'cancelled'].includes(req.params.status)) s.setBroadcastStatus(req.params.status);
  res.redirect('/s/' + s.id + '?ver=contactos');
});
app.post('/s/:id/profile', async (req, res) => {
  const s = get(req, res); if (!s) return;
  s.config.profileStatus = String(req.body.profileStatus || '').trim().slice(0, 139); s.save();
  await s.applyProfileStatus();
  res.redirect('/s/' + s.id + '?ver=perfil');
});
app.post('/s/:id/delete', adminOnly, async (req, res) => {
  const s = get(req, res); if (!s) return;
  s.stopped = true; s.deleted = true;
  const sock = s.sock; s.sock = null;
  if (sock) { try { await sock.logout(); } catch {} try { sock.end(undefined); } catch {} }
  await s.stop();
  sessions.delete(s.id);
  fs.rmSync(s.dir, { recursive: true, force: true });
  console.info(`[${s.label}] Número eliminado del bot.`);
  res.redirect('/');
});

app.post('/s/:id/mensajes/clear', (req, res) => { const s = get(req, res); if (!s) return; s.clearMsgLog(); s.log('Registro de mensajes vaciado.'); res.redirect('/s/' + s.id + '?ver=historial'); });

// ---- Puente de Telegram (cuenta de usuario): login y estado ----
app.post('/tg/send-code', adminOnly, async (req, res) => {
  const r = await tgUser.sendCode(req.body.phone || '');
  res.redirect('/?ver=telegram&tg=' + encodeURIComponent(r.error ? ('Error: ' + r.error) : 'Código enviado. Escríbelo abajo.'));
});
app.post('/tg/sign-in', adminOnly, async (req, res) => {
  const r = await tgUser.signIn(req.body.code || '', req.body.password || '');
  let msg = 'Listo.';
  if (r.error) msg = 'Error: ' + r.error;
  else if (r.needPassword) msg = 'Tienes verificación en 2 pasos: vuelve a poner el código y tu contraseña.';
  else if (r.ok) msg = '¡Sesión de Telegram iniciada! 🎉';
  res.redirect('/?ver=telegram&tg=' + encodeURIComponent(msg));
});
app.post('/tg/logout', adminOnly, async (req, res) => { await tgUser.logout(); res.redirect('/?ver=telegram&tg=' + encodeURIComponent('Sesión de Telegram cerrada.')); });

// ---- Respaldo de datos (solo admin) ----
app.get('/respaldo', adminOnly, (req, res) => res.send(page('Respaldo · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('respaldo', 'Respaldo')}<p>Guarda una copia de tus datos. GitHub solo guarda el código.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <section><h2>Descargar</h2><p>Incluye números, respuestas, usuarios, citas, catálogo, historial y solicitudes. No incluye las sesiones de WhatsApp.</p>
    <p><small>Trae datos privados de tus clientes: guárdalo en un lugar seguro y no lo subas a GitHub. Si no baja desde la app, abre el panel en Chrome.</small></p>
    <a class="pay" href="/respaldo/descargar" download>Descargar respaldo</a></section>
  <section><h2>Restaurar</h2><p><small>Reemplaza los datos de los números y usuarios que vienen en el archivo. El panel se reinicia y tarda cerca de un minuto.</small></p>
    <label for="rf">Archivo de respaldo</label><input type="file" id="rf" accept=".json,application/json"><button class="warnb" id="rb">Restaurar</button><p id="rm" aria-live="polite"></p></section>
  <script>(function(){var b=document.getElementById('rb'),f=document.getElementById('rf'),m=document.getElementById('rm');b.addEventListener('click',function(){var x=f.files[0];if(!x){m.textContent='Elige el archivo.';return;}
    if(!confirm('¿Reemplazar los datos actuales con los del respaldo?'))return;b.disabled=true;m.textContent='Restaurando…';
    fetch('/respaldo/restaurar',{method:'POST',headers:{'Content-Type':'text/plain'},body:x}).then(function(r){return r.text().then(function(t){m.textContent=t;b.disabled=r.ok;});}).catch(function(){m.textContent='Se cortó la conexión. Espera un minuto y revisa tus números.';});});})();</script>`)));
app.get('/respaldo/descargar', adminOnly, (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `attachment; filename="respaldo-multibot-${localNow().day}.json"`);
  res.send(JSON.stringify(respaldo.create(DATA_DIR)));
});
app.post('/respaldo/restaurar', adminOnly, express.text({ type: 'text/plain', limit: '60mb' }), (req, res) => {
  const r = respaldo.check(typeof req.body === 'string' ? req.body : '');
  if (r.error) return res.status(400).send(r.error);
  try {
    fs.writeFileSync(path.join(DATA_DIR, 'respaldo-anterior.json'), JSON.stringify(respaldo.create(DATA_DIR)), { mode: 0o600 });
    for (const s of sessions.values()) { s.stopped = true; s.deleted = true; }  // que nada en memoria pise lo restaurado
    respaldo.write(DATA_DIR, r.entries);
  } catch (e) { console.error('[Respaldo] ' + e.message); res.status(500).send('No se pudo restaurar: ' + e.message); setTimeout(() => process.exit(1), 1500); return; }
  console.info(`[Respaldo] Restaurados ${r.sessions} número(s). Reiniciando.`);
  res.send(`Listo: ${r.sessions} número(s) restaurados. El panel se está reiniciando; vuelve a entrar en un minuto.`);
  setTimeout(() => process.exit(0), 1500);                                      // Render lo levanta de nuevo con los datos restaurados
});

// ---- Tutorial en video ----
app.get('/tutorial', (req, res) => {
  const v = tutorial.info();
  res.send(page('Tutorial · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('tutorial', 'Tutorial')}<p>Mira cómo se usa la app, paso a paso.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <section>${v ? `<video class="video" controls playsinline preload="metadata" src="/tutorial/video?v=${v.at}"></video>` : `<div class="empty">${icon('tutorial')}<p>${req.isAdmin ? 'Todavía no has subido el video.' : 'El video estará aquí muy pronto.'}</p></div>`}</section>
  ${req.isAdmin ? `<section><h2>${v ? 'Cambiar el video' : 'Subir el video'}</h2><p><small>MP4, MOV o WEBM, máximo 150 MB. No enseñes contraseñas ni datos de clientes: lo ven todos los que entran al panel.</small></p>
    <label for="tf">Video</label><input type="file" id="tf" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"><progress id="tp" max="100" value="0" hidden></progress><p id="tm" aria-live="polite"></p>
    <button type="button" id="tb">Subir video</button>${v ? `<form method="post" action="/tutorial/borrar" onsubmit="return confirm('¿Quitar el video?')" style="margin-top:12px"><button class="danger">Quitar video</button></form>` : ''}</section>
  <script>(function(){var f=document.getElementById('tf'),b=document.getElementById('tb'),m=document.getElementById('tm'),p=document.getElementById('tp');b.addEventListener('click',function(){var x=f.files[0];if(!x){m.textContent='Elige el video.';return;}if(x.size>157286400){m.textContent='Pesa más de 150 MB. Usa uno más corto.';return;}
    var t=x.type||({mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'})[x.name.split('.').pop().toLowerCase()]||'',q=new XMLHttpRequest();b.disabled=true;p.hidden=false;m.textContent='Subiendo… no cierres esta pantalla.';q.open('POST','/tutorial');q.setRequestHeader('Content-Type',t||'application/octet-stream');
    q.upload.onprogress=function(e){if(e.lengthComputable)p.value=e.loaded/e.total*100;};q.onload=function(){if(q.status===200)location.href='/tutorial?msg='+encodeURIComponent(q.responseText);else{m.textContent=q.responseText;b.disabled=false;p.hidden=true;}};q.onerror=function(){m.textContent='Se cortó la conexión. Inténtalo otra vez.';b.disabled=false;p.hidden=true;};q.send(x);});})();</script>` : req.isSeller ? '' : `<p>¿Te quedó una duda? <a href="/asistente">Pregúntale al Asistente</a>.</p>`}`));
});
app.get('/tutorial/video', (req, res) => tutorial.send(req, res));
app.post('/tutorial', adminOnly, (req, res) => tutorial.save(req, (code, text) => { if (!res.headersSent) res.status(code).send(text); }));
app.post('/tutorial/borrar', adminOnly, (req, res) => { tutorial.remove(); res.redirect('/tutorial?msg=' + encodeURIComponent('Video quitado.')); });

// ---- Sugerencias: ideas de los clientes y del propio admin ----
app.get('/sugerencias', (req, res) => {
  const A = req.isAdmin, u = req.user.username, items = solicitudes.ideas().filter(x => A || x.user === u).slice(0, 100);
  const html = page('Sugerencias · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('sugerencias', 'Sugerencias')}<p>${A ? 'Las ideas de tus clientes y las tuyas, en un solo lugar.' : '¿Qué te gustaría que tuviera la app?'}</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <section><form method="post" action="/sugerencias"><label for="st">${A ? 'Apuntar una idea' : 'Tu sugerencia'}</label><textarea id="st" name="texto" rows="4" maxlength="2000" required placeholder="Me gustaría que…"></textarea><button>${A ? 'Guardar idea' : 'Enviar sugerencia'}</button></form></section>
  ${items.length ? `<h2 class="mt">${A ? 'Recibidas' : 'Las que has enviado'} (${items.length})</h2>` + items.map(x => `<section><p><span class="badge ${x.done ? 'ok' : 'warn'}">${x.done ? 'Revisada' : 'Nueva'}</span> <small>${A ? esc(x.user === u ? 'Tuya' : showPhone(users.displayName(x.user))) + ' · ' : ''}${ago(x.at)}</small></p><div class="log">${esc(x.text)}</div>${x.reply ? `<p><b>Respuesta:</b></p><div class="log">${esc(x.reply)}</div>` : ''}
    ${A && !x.done ? `<form method="post" action="/sugerencias/${esc(x.id)}">${x.user === u ? '' : '<label>Respuesta (opcional)</label><textarea name="reply" rows="2"></textarea>'}<button class="ghost">Marcar como revisada</button></form>` : ''}</section>`).join('') : ''}`);
  if (!A) solicitudes.markSeen(u, true);
  res.send(html);
});
app.post('/sugerencias', (req, res) => {
  const r = solicitudes.create({ user: req.user.username, sessionId: '', label: 'Sugerencia', type: 'sugerencia', text: req.body.texto, noLimit: req.isAdmin });
  if (r.ok && !req.isAdmin) notifyAdmin(r.item).catch(() => {});
  res.redirect('/sugerencias?msg=' + encodeURIComponent(r.error || (req.isAdmin ? 'Idea guardada.' : '¡Gracias! Ya recibimos tu sugerencia.')));
});
app.post('/sugerencias/:rid', adminOnly, (req, res) => { const r = solicitudes.answer(req.params.rid, req.body.reply); res.redirect('/sugerencias?msg=' + encodeURIComponent(r.error || 'Marcada como revisada.')); });

// ---- Pagos: enlace de la pasarela (solo admin) ----
app.get('/pagos', adminOnly, (req, res) => res.send(page('Pagos · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('pagos', 'Pagos')}<p>Tus clientes ven un botón “Pagar” que abre tu pasarela.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <section><form method="post" action="/pagos"><label for="pl">Enlace de tu pasarela (vacío = no mostrar el botón)</label>
    <input id="pl" name="link" inputmode="url" autocapitalize="none" maxlength="1000" value="${esc(pagos.link())}" placeholder="https://..."><button>Guardar</button></form>
    ${pagos.link() ? `<p style="margin-top:14px"><small>Así lo ven. Tócalo para probar que abra bien:</small></p>${payButton()}` : ''}
    <p><small>El pago no renueva solo: cuando te llegue, entra al número → Renta → +30 días.</small></p></section>`)));
app.post('/pagos', adminOnly, (req, res) => {
  const r = pagos.setLink(req.body.link);
  res.redirect('/pagos?msg=' + encodeURIComponent(r.error || (pagos.link() ? 'Guardado. Tus clientes ya ven el botón.' : 'Guardado. El botón quedó oculto.')));
});

// ---- Cuestionario "Configura tu bot" (cliente dueño del número o admin) ----
app.get('/s/:id/configurar', (req, res) => {
  const s = get(req, res); if (!s) return;
  if (inStock(s)) return res.redirect('/s/' + s.id);
  const p = s.config.profile || {};
  const field = ([k, q, ex, rows]) => `<label for="q-${k}">${esc(q)}</label>` + (rows > 1
    ? `<textarea id="q-${k}" name="${k}" rows="${rows}" placeholder="${esc(ex)}">${esc(p[k] || '')}</textarea>`
    : `<input id="q-${k}" name="${k}" maxlength="400" value="${esc(p[k] || '')}" placeholder="${esc(ex)}"${k === 'negocio' ? ' required' : ''}>`);
  const options = (list, sel) => list.map(([v, t]) => `<option value="${v}" ${sel === v ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const samples = s.config.profile ? ['¿Qué venden?', '¿Cuánto cuesta?', '¿A qué hora abren?', '¿Dónde están?', '¿Cómo puedo pagar?', 'Quiero hablar con una persona']
    .map(q => { const r = s.testQuestion(q); return `👤 ${q}\n🤖 ${r ? r.reply : ia.ready() ? '(Lo contesta la IA con los datos que pusiste)' : s.config.autoReplyFallback || s.config.autoReplyWelcome}`; }).join('\n\n') : '';
  res.send(page('Configura tu bot · ' + s.label, `${topBar(req)}
  <a class="back" href="/s/${s.id}">${backIcon}Menú de ${esc(s.label)}</a>
  <h1>Configura tu bot</h1><p>Contesta lo que aplique; lo demás déjalo vacío. Puedes volver y cambiarlo cuando quieras.</p>
  ${req.query.listo ? `<p role="status">✅ Guardado.${s.isConnected ? ' Tu bot ya contesta con esta información.' : ''}</p>` : ''}
  ${req.query.listo && p.cita && !s.config.bookingEnabled ? `<p class="note">Tu bot ya explica cómo hacer un pedido o una cita, pero todavía no los anota. <a href="/s/${s.id}?ver=agenda">Activa Citas y pedidos</a> para que pida los datos y te los deje guardados.</p>` : ''}
  ${req.query.listo && !s.isConnected ? `<p class="note">Falta vincular tu WhatsApp para que empiece a contestar. <a href="/s/${s.id}?ver=conexion">Vincular ahora</a></p>` : ''}
  ${samples ? `<section><h2>Así contestaría</h2><div class="log">${esc(samples)}</div><p style="margin-top:12px"><a href="/s/${s.id}/conocimiento">Probar otra pregunta</a></p></section>` : ''}
  <form method="post" action="/s/${s.id}/configurar">
  <section><h2>1. Tu negocio</h2>${perfil.QUESTIONS.map(field).join('')}</section>
  <section><h2>2. ¿Cómo quieres que responda?</h2>
    <label for="q-tono">Estilo</label><select id="q-tono" name="tono">${options(Object.entries(perfil.TONES).map(([k, v]) => [k, v[0]]), p.tono || 'amigable')}</select>
    <label for="q-nosabe">Cuando no sepa la respuesta</label><select id="q-nosabe" name="noSabe">${options(Object.entries(perfil.UNKNOWN), p.noSabe || 'confirmar')}</select>
  </section>
  <section><h2>3. Excepciones</h2>${perfil.SPECIAL.map(field).join('')}
    <label class="chk"><input type="checkbox" name="activar" ${s.config.autoReplyEnabled || !s.config.profile ? 'checked' : ''}> Que el bot conteste solo a mis clientes</label>
    <button>Guardar y enseñar a mi bot</button>
  </section></form>
  ${req.isAdmin ? '' : `<p>¿Necesitas algo que no está aquí? <a href="/ayuda?numero=${s.id}">Escríbenos directo</a></p>`}`));
});
app.post('/s/:id/configurar', (req, res) => {
  const s = get(req, res); if (!s) return;
  if (inStock(s)) return res.redirect('/s/' + s.id);
  const n = s.applyProfile(perfil.clean(req.body));
  s.config.autoReplyEnabled = req.body.activar === 'on';
  s.save(); s.log(`Cuestionario guardado: ${n} respuesta(s) listas.`);
  res.redirect(`/s/${s.id}/configurar?listo=1`);
});

// ---- Contacto directo: solicitudes del cliente al administrador ----
const SUPPORT_DEFAULT = '529843974014';   // el de conocimiento.txt; se cambia en Solicitudes
const supportPhone = () => solicitudes.phone() || SUPPORT_DEFAULT;
const waLink = (phone, text) => `https://wa.me/${digits(phone)}?text=${encodeURIComponent(text)}`;
const solCard = (x, extra = '') => `<div class="card" style="margin:10px 0">
    <p><span class="badge ${x.done ? 'off' : 'warn'}">${x.done ? 'Atendida' : 'Pendiente'}</span> <small>${esc(solicitudes.TYPES[x.type] || '')} · ${esc(x.label)} · ${ago(x.at)}</small></p>
    <div class="log">${esc(x.text)}</div>
    ${x.reply ? `<p><b>Respuesta:</b></p><div class="log">${esc(x.reply)}</div>` : ''}${extra}</div>`;
// Aviso por WhatsApp al admin desde uno de SUS números conectados (nunca desde el de un cliente).
async function notifyAdmin(item) {
  await sendFromAdmin(supportPhone(), `🔔 Solicitud de ${users.displayName(item.user)} (${item.label})\n${solicitudes.TYPES[item.type] || 'Sugerencia'}\n\n${item.text}\n\n${item.type === 'sugerencia' ? 'Está en el panel → Más → Sugerencias.' : 'Contéstala en el panel → Solicitudes.'}`);
}
// ---- Asistente: enseña a usar la app ----
const GUIDE_AI_DAILY = 15, guideUse = new Map();
function guideAllowed(user) {
  const day = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10), u = guideUse.get(user);
  if (!u || u.day !== day) { for (const [k, v] of guideUse) if (v.day !== day) guideUse.delete(k); guideUse.set(user, { day, n: 1 }); return true; }
  return ++u.n <= GUIDE_AI_DAILY;
}
app.get('/asistente', (req, res) => {
  const chips = ['Empezar', 'Conectar el número', 'Enseñarle respuestas', 'Que no contesta', 'Pasar a una persona', 'Citas y pedidos'];
  res.send(page('Asistente · Multi Bot', `${topBar(req)}
  ${title('asistente', 'Asistente')}<p>Pregúntame cómo usar la app.</p>
  <div class="chat" id="chat" aria-live="polite"><div class="msg bot">Hola 👋 ¿Qué quieres hacer? Elige un tema o escríbelo con tus palabras.</div></div>
  <div class="chips" id="chips">${chips.map(x => `<button type="button">${x}</button>`).join('')}</div>
  <form class="row ask" id="f"><input id="q" maxlength="300" autocomplete="off" aria-label="Tu pregunta" placeholder="¿Cómo le enseño algo nuevo?" required><button>Enviar</button></form>
  <script>(function(){var c=document.getElementById('chat'),f=document.getElementById('f'),q=document.getElementById('q'),busy=false;
    function add(t,who,link){var d=document.createElement('div');d.className='msg '+who;d.textContent=t;if(link){var a=document.createElement('a');a.href=link.href;a.textContent=link.texto;d.appendChild(a);}c.appendChild(d);window.scrollTo(0,document.documentElement.scrollHeight);return d;}
    function ask(t){t=t.trim();if(!t||busy)return;busy=true;document.getElementById('chips').hidden=true;add(t,'yo');var w=add('Buscando…','bot');
      fetch('/asistente',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'texto='+encodeURIComponent(t)}).then(function(r){if(!r.ok)throw 0;return r.json();}).then(function(r){w.remove();add(r.texto,'bot',r.enlace);}).catch(function(){w.remove();add('No pude contestar. Revisa tu internet e inténtalo de nuevo.','bot');}).then(function(){busy=false;});}
    f.addEventListener('submit',function(e){e.preventDefault();var t=q.value;q.value='';ask(t);});
    document.getElementById('chips').addEventListener('click',function(e){if(e.target.tagName==='BUTTON')ask(e.target.textContent);});})();</script>`));
});
app.post('/asistente', async (req, res) => {
  const texto = String(req.body.texto || '').trim().slice(0, 300);
  const mine = visibleSessions(req), id = mine.length === 1 ? mine[0].id : '';
  const ayuda = req.isAdmin ? null : { href: '/ayuda', texto: 'Pedir ayuda' };
  const out = (t, enlace) => res.json({ texto: t, ...(enlace ? { enlace } : {}) });
  if (!texto) return out('Escribe tu pregunta.');
  const x = guia.buscar(texto);
  if (x) { const href = guia.enlace(x, id); return out(x.r, href && { href, texto: href === '/' ? 'Elegir número' : x.b }); }
  const r = ia.ready() && guideAllowed(req.user.username) ? await ia.askAI(texto, { system: guia.SISTEMA }).catch(() => null) : null;
  if (r && !/NO_SE/.test(r)) return out(r.slice(0, 900));
  out(req.isAdmin ? 'Eso todavía no lo tengo en la guía. Prueba con otras palabras.' : 'Eso no lo sé todavía. Mándanos tu pregunta y te contestamos aquí mismo.', ayuda);
});
app.get('/ayuda', (req, res) => {
  if (req.isAdmin) return res.redirect('/solicitudes');
  const u = req.user.username, mine = visibleSessions(req);
  const items = solicitudes.forUser(u);
  const html = page('Pedir ayuda · Multi Bot', `${topBar(req)}
  <a class="back" href="/">${backIcon}Mis números</a>${title('ayuda', 'Pedir ayuda')}<p>Cuéntanos qué necesitas. La respuesta aparece aquí mismo.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <section><form method="post" action="/ayuda">
    <label for="h-n">¿De qué número?</label><select id="h-n" name="numero">${mine.map(s => `<option value="${s.id}" ${req.query.numero === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}<option value="">De mi cuenta</option></select>
    <label for="h-t">¿Qué necesitas?</label><select id="h-t" name="tipo">${Object.entries(solicitudes.TYPES).map(([k, t]) => `<option value="${k}" ${req.query.tipo === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
    <label for="h-x">Explícalo con tus palabras</label><textarea id="h-x" name="texto" rows="5" maxlength="2000" required placeholder="Quiero que el bot también conteste sobre envíos a Playa del Carmen…"></textarea>
    <button>Enviar solicitud</button></form>
    <p style="margin-top:14px"><a href="${esc(waLink(supportPhone(), `Hola, soy ${showPhone(users.displayName(u))}. Necesito ayuda con mi bot.`))}" target="_blank" rel="noopener">O escríbenos por WhatsApp</a></p>
  </section>
  ${items.length ? `<section><h2>Mis solicitudes</h2>${items.slice(0, 30).map(x => solCard(x)).join('')}</section>` : ''}`);
  solicitudes.markSeen(u);
  res.send(html);
});
app.post('/ayuda', (req, res) => {
  if (req.isAdmin) return res.redirect('/solicitudes');
  const s = sessions.get(String(req.body.numero || ''));
  const own = s && canSee(req, s) ? s : null;
  const r = solicitudes.create({ user: req.user.username, sessionId: own?.id || '', label: own?.label || 'Cuenta', type: req.body.tipo, text: req.body.texto });
  if (r.ok) notifyAdmin(r.item);
  res.redirect('/ayuda?msg=' + encodeURIComponent(r.error || 'Recibido. Te contestamos aquí mismo.'));
});
app.get('/solicitudes', adminOnly, (req, res) => {
  const items = solicitudes.all();
  res.send(page('Solicitudes · Multi Bot', `${topBar(req)}
  <a class="back" href="/">${backIcon}Todos los números</a>${title('solicitudes', 'Solicitudes')}<p>Lo que te piden tus clientes desde su panel.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <section>${items.slice(0, 100).map(x => solCard(x, `
    <p><small>De: <b>${esc(showPhone(users.displayName(x.user)))}</b>${/^\d{10}$/.test(x.user) ? ` · <a href="${esc(waLink('52' + x.user, 'Hola, sobre tu solicitud del bot: '))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${sessions.has(x.sessionId) ? ` · <a href="/s/${esc(x.sessionId)}/configurar">Configurar su bot</a> · <a href="/s/${esc(x.sessionId)}/conocimiento">Conocimiento</a>` : ''}</small></p>
    ${x.done ? '' : `<form method="post" action="/solicitudes/${esc(x.id)}"><label>Respuesta (la ve en su panel; vacía = solo marcar atendida)</label><textarea name="reply" rows="3"></textarea><button>Responder y cerrar</button></form>`}`)).join('') || `<div class="empty">${icon('solicitudes')}<p>No hay solicitudes.</p></div>`}</section>
  <section><h2>Tu WhatsApp de contacto</h2><form method="post" action="/solicitudes-telefono">
    <p>Ahí te escriben tus clientes y te avisa el bot.</p>
    ${adminSender() && digits(adminSender().config.phone).slice(-10) === digits(supportPhone()).slice(-10) ? '<p class="note">Es el mismo número del bot, y no se puede avisar a sí mismo. Pon tu número personal.</p>' : ''}<label for="sp">Número con código de país</label><input id="sp" name="phone" inputmode="tel" value="${esc(supportPhone())}" required><button>Guardar</button></form></section>`));
});
app.post('/solicitudes/:rid', adminOnly, (req, res) => {
  const r = solicitudes.answer(req.params.rid, req.body.reply);
  res.redirect('/solicitudes?msg=' + encodeURIComponent(r.error || 'Solicitud cerrada.'));
});
app.post('/solicitudes-telefono', adminOnly, (req, res) => {
  let p = digits(req.body.phone); if (p.length === 10) p = '52' + p;
  if (p.length < 11 || p.length > 15) return res.redirect('/solicitudes?msg=' + encodeURIComponent('Ese número no parece válido.'));
  solicitudes.setPhone(p);
  res.redirect('/solicitudes?msg=' + encodeURIComponent('Número guardado.'));
});

// ---- Conocimiento de cada número (lo edita el admin o el cliente dueño del número) ----
const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 60 ? `hace ${Math.max(1, m)} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} ${Math.round(m / 1440) === 1 ? 'día' : 'días'}`; };
app.get('/s/:id/conocimiento', (req, res) => {
  const s = get(req, res); if (!s) return;
  const rules = s.config.autoReplyRules || [];
  const pend = s.pendingSorted();
  const msg = req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : '';
  const q = String(req.query.probar || '').slice(0, 300);
  let test = '';
  if (q) {
    const r = s.testQuestion(q);
    test = r
      ? `<p role="status">✅ Contestaría con la respuesta <b>${r.source === 'propia' ? 'propia' : r.source === 'persona' ? 'de pasar a una persona' : s.usesGeneral ? 'general o compartida' : 'del catálogo'}</b> “${esc(r.match)}”:</p><div class="log">${esc(r.reply)}</div>`
      : `<p role="status">❓ No hay una respuesta guardada para eso. ${ia.ready() ? 'La IA contestaría con los datos de tu negocio y te dejaría la pregunta en “Sin contestar”. Si quieres una respuesta fija, agrégala abajo.' : s.config.autoReplyFallback ? 'Mandaría tu mensaje de “no entendí”. Agrégala abajo.' : 'Mandaría la bienvenida. Agrégala abajo.'}</p>`;
  }
  const pendHtml = pend.map(p => `<div class="card">
      <h3>“${esc(p.q)}”</h3>
      <p><small>${p.count > 1 ? `<b>${p.count} veces</b> · ` : ''}${ago(p.at)} · de ${p.who.map(w => '+' + esc(w)).join(', ')}</small></p>
      <form method="post" action="/s/${s.id}/conocimiento/add">
        <input type="hidden" name="pendingId" value="${esc(p.id)}">
        <label>Palabras que la activan (separadas por coma)</label><input name="match" value="${esc(p.key)}" required>
        <label>Respuesta</label><textarea name="reply" rows="${p.sug ? 5 : 3}" required>${esc(p.sug || '')}</textarea>
        ${p.sug ? '<p><small>Esto contestó la IA. Revísalo antes: lo que apruebes se lo dirá a todos.</small></p>' : ''}
        <button>${p.sug ? 'Aprobar y aprender' : 'Enseñar'}</button>
      </form>
      <form method="post" action="/s/${s.id}/pendientes/${esc(p.id)}/ignore" style="margin-top:8px"><button class="ghost">Ignorar</button></form>
    </div>`).join('');
  const rulesHtml = rules.map(r => `<details class="card" style="margin:8px 0">
      <summary style="cursor:pointer"><b style="color:var(--gold-light)">${esc(r.match)}</b><br><small>${esc(r.reply.slice(0, 90))}${r.reply.length > 90 ? '…' : ''}</small></summary>
      <form method="post" action="/s/${s.id}/conocimiento/${esc(r.id)}/edit">
        <label>Palabras que la activan</label><input name="match" value="${esc(r.match)}" required>
        <label>Respuesta</label><textarea name="reply" rows="4" required>${esc(r.reply)}</textarea>
        <button>Guardar</button>
      </form>
      <form method="post" action="/s/${s.id}/conocimiento/${esc(r.id)}/delete" onsubmit="return confirm('¿Borrar esta respuesta?')" style="margin-top:8px"><button class="danger">Borrar</button></form>
    </details>`).join('') || '<p><small>Todavía no hay respuestas propias. Agrega la primera arriba.</small></p>';
  const mine = new Set(rules.map(r => r.bid).filter(Boolean)), shared = s.usesBrain ? cerebro.pairs().filter(p => !mine.has(p.id)) : [];
  const brainHtml = !req.isAdmin || !s.usesGeneral ? '' : `<section><h2>Compartido con Absolute IA</h2>
    <p>${badge([cerebro.status() === 'Conectado' ? 'ok' : cerebro.ready() ? 'warn' : 'off', cerebro.status()])}</p>
    ${cerebro.ready() ? `<p><small>${cerebro.pairs().length} respuestas y ${cerebro.lessons().length} lecciones para WhatsApp. Lo que apruebes aquí también lo aprende tu IA.</small></p>
    <form method="post" action="/s/${s.id}/cerebro/actualizar"><button class="ghost">Actualizar ahora</button></form>
    ${shared.map(p => `<details class="card" style="margin:8px 0"><summary><b>${esc(p.pregunta)}</b></summary><div class="log" style="margin-top:10px">${esc(p.respuesta)}</div>
      <form method="post" action="/s/${s.id}/cerebro/${esc(p.id)}/olvidar" onsubmit="return confirm('¿Que los dos olviden esta respuesta?')" style="margin-top:8px"><button class="danger">Olvidar</button></form></details>`).join('')}` : '<p><small>Falta poner <b>ABSOLUTE_IA_TOKEN</b> en Render, Environment.</small></p>'}</section>`;
  const ver = req.query.ver === 'pendientes' ? 'pendientes' : req.query.ver === 'varias' ? 'varias' : '';
  const tab = (v, t) => `<a href="/s/${s.id}/conocimiento${v ? '?ver=' + v : ''}" class="${ver === v ? 'on' : ''}">${t}</a>`;
  res.send(page('Conocimiento · ' + s.label, `${topBar(req)}
  <a class="back" href="/s/${s.id}">${backIcon}Menú de ${esc(s.label)}</a>
  <h1>${ver === 'pendientes' ? 'Preguntas sin contestar' : 'Enseñarle respuestas'}</h1>
  <nav class="tabs">${tab('', `Respuestas (${rules.length})`)}${tab('pendientes', `Sin contestar (${pend.length})`)}${tab('varias', 'Pegar varias')}</nav>
  <p>Lo que el bot de <b>${esc(s.label)}</b> sabe contestar.${s.config.autoReplyEnabled ? '' : ' <span class="badge warn">El bot está apagado en este número</span>'}</p>
  ${msg}
  ${ver === 'pendientes' ? `<section><h2>Preguntas sin respuesta (${pend.length})</h2>
    <p><small>Lo que te preguntaron y el bot no encontró en su conocimiento. Escribe la respuesta y la aprende al instante. Las más repetidas salen primero.</small></p>
    ${pend.length ? `<div class="cards">${pendHtml}</div>
      <form method="post" action="/s/${s.id}/pendientes/clear" onsubmit="return confirm('¿Ignorar todas las preguntas pendientes?')" style="margin-top:12px"><button class="ghost">Ignorar todas</button></form>`
      : '<p><small>🎉 Nada pendiente. Aquí aparecerán las preguntas que el bot no sepa contestar.</small></p>'}
  </section>` : ver === 'varias' ? `<section><h2>Pegar varias</h2>
    <form method="post" action="/s/${s.id}/conocimiento/import">
      <label>Una por línea: <b>palabras = respuesta</b></label>
      <textarea name="lines" rows="5" placeholder="horario = Atendemos de 9am a 6pm.&#10;ubicación, dirección = Estamos en Av. Tulum 123, Cancún."></textarea>
      <button>Agregar todas</button>
    </form>
  </section>` : `<section><h2>Probar</h2>
    <form method="get" action="/s/${s.id}/conocimiento"><div class="row"><input name="probar" value="${esc(q)}" placeholder="Escribe una pregunta como si fueras cliente"><button>Probar</button></div></form>
    ${test}
  </section>

  <section><h2>Agregar respuesta</h2>
    <form method="post" action="/s/${s.id}/conocimiento/add">
      <label>Palabras o frases que la activan (separadas por coma)</label><input name="match" placeholder="precio, cuánto cuesta, planes" required>
      <label>Respuesta</label><textarea name="reply" rows="4" placeholder="Nuestros planes empiezan en $150 al mes." required></textarea>
      <button>Agregar</button>
    </form>
    <p><small>Trucos: separa con <b>||</b> varias versiones y el bot elige una al azar.${req.isAdmin ? ' Escribe <b>audio:archivo.ogg</b> o <b>video:archivo.mp4 | texto</b> para mandar un archivo del repo.' : ''}</small></p>
  </section>

  <section><h2>Respuestas propias (${rules.length})</h2>
    <p><small>Toca una para editarla.</small></p>
    ${rulesHtml}
  </section>${brainHtml}`}`));
});
const backToKb = (res, s, msg, ver = '') => res.redirect(`/s/${s.id}/conocimiento?${ver ? 'ver=' + ver + '&' : ''}msg=` + encodeURIComponent(msg));
app.post('/s/:id/conocimiento/add', (req, res) => {
  const s = get(req, res); if (!s) return;
  const asked = req.body.pendingId ? s.pending.find(p => p.id === String(req.body.pendingId))?.q : '';
  const r = s.addRule(req.body.match, req.body.reply);
  const back = req.body.pendingId ? 'pendientes' : '';
  if (r.error) return backToKb(res, s, 'Error: ' + r.error, back);
  if (req.body.pendingId) s.dismissPending(String(req.body.pendingId));
  s.shareRule(r.rule, asked).catch(e => s.log('Error al guardar en Absolute IA: ' + e.message));
  s.log(`Conocimiento: respuesta agregada (“${r.rule.match}”).`);
  backToKb(res, s, `Listo, ya sabe contestar “${r.rule.match}”.${r.learned ? ` También resolvió ${r.learned} pregunta(s) pendiente(s).` : ''}`, back);
});
app.post('/s/:id/conocimiento/import', (req, res) => {
  const s = get(req, res); if (!s) return;
  const r = s.importRules(req.body.lines);
  if (r.added) s.log(`Conocimiento: ${r.added} respuesta(s) agregadas de golpe.`);
  backToKb(res, s, `${r.added} respuesta(s) agregadas.${r.skipped ? ` ${r.skipped} línea(s) no se pudieron leer (formato: palabras = respuesta).` : ''}`);
});
app.post('/s/:id/conocimiento/:rid/edit', (req, res) => {
  const s = get(req, res); if (!s) return;
  const r = s.updateRule(req.params.rid, req.body.match, req.body.reply);
  if (r.ok) s.shareRule(r.rule).catch(e => s.log('Error al guardar en Absolute IA: ' + e.message));
  backToKb(res, s, r.error ? 'Error: ' + r.error : `Respuesta “${r.rule.match}” guardada.${r.learned ? ` Resolvió ${r.learned} pregunta(s) pendiente(s).` : ''}`);
});
app.post('/s/:id/conocimiento/:rid/delete', (req, res) => {
  const s = get(req, res); if (!s) return;
  const bid = s.config.autoReplyRules.find(x => x.id === req.params.rid)?.bid;
  s.deleteRule(req.params.rid);
  if (bid && s.usesBrain) cerebro.forget(bid).then(ok => { if (!ok) s.log('No se pudo borrar esa respuesta en Absolute IA.'); });
  backToKb(res, s, 'Respuesta borrada.');
});
app.post('/s/:id/pendientes/:pid/ignore', (req, res) => { const s = get(req, res); if (!s) return; s.dismissPending(req.params.pid); backToKb(res, s, 'Pregunta ignorada.', 'pendientes'); });
app.post('/s/:id/pendientes/clear', (req, res) => { const s = get(req, res); if (!s) return; s.clearPending(); backToKb(res, s, 'Se ignoraron todas las preguntas pendientes.', 'pendientes'); });

app.post('/s/:id/cerebro/actualizar', adminOnly, async (req, res) => { const s = get(req, res); if (!s) return; backToKb(res, s, await cerebro.sync() ? 'Actualizado desde Absolute IA.' : 'No se pudo actualizar. Absolute IA: ' + cerebro.status() + '.'); });
app.post('/s/:id/cerebro/:bid/olvidar', adminOnly, async (req, res) => { const s = get(req, res); if (!s) return; backToKb(res, s, s.usesBrain && await cerebro.forget(req.params.bid) ? 'Listo, los dos la olvidaron.' : 'No se pudo borrar. Absolute IA: ' + cerebro.status() + '.'); });

// ---- Inventario de eSIMs con código de acceso (solo admin) ----
const fmtPhone = p => { const d = users.phoneKey(p); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d; };
// Texto para el cliente. Todos entran por la app, así que no lleva enlace.
const ticketOf = s => `Número: ${fmtPhone(s.config.phone)}\nCódigo de activación: ${s.config.activation.code}\n\nAbre la app, escribe tu número y luego este código. Ahí mismo creas tu contraseña.`;
const COPY_JS = `document.addEventListener('click',function(e){var b=e.target.closest('.copy');if(!b)return;var ok=function(){b.textContent='Copiado';setTimeout(function(){b.textContent='Copiar para mandar al cliente';},2000);};
      var old=function(){var a=document.createElement('textarea');a.value=b.dataset.t;document.body.appendChild(a);a.select();var y=document.execCommand('copy');a.remove();if(y)ok();else b.textContent='Mantén presionado el texto para copiarlo';};
      if(navigator.clipboard)navigator.clipboard.writeText(b.dataset.t).then(ok,old);else old();});`;
// Venta: config.sale = { by, client, phone, at }. Apartado = vendido pero el cliente todavía no activa.
// Prueba gratis: sale.trial. Al renovar se marca sale.paidAt y ya cuenta como venta.
const TRIAL_DAYS = 5;
const isTrial = s => Boolean(s.config.sale?.trial && !s.config.sale.paidAt);
const endTrial = s => { if (isTrial(s)) s.config.sale.paidAt = Date.now(); };   // renovó por un mes o más
const hadTrial = phone => { const k = users.phoneKey(phone); return Boolean(k) && [...sessions.values()].some(s => s.config.sale?.trial && users.phoneKey(s.config.sale.phone) === k); };
const paidSales = list => list.filter(s => !isTrial(s) && thisMonth(s.config.sale.paidAt || s.config.sale.at)).length;
const trialTag = s => isTrial(s) ? ' · prueba gratis' : '';
function startSale(s, by, client, phone, trial) {
  s.config.sale = { by, client, phone, at: Date.now() }; s.config.client = client;
  if (trial) { s.config.sale.trial = true; s.config.sale.fullDays = s.config.activation.days; s.config.activation.days = TRIAL_DAYS; }
}
const isHeld = s => inStock(s) && Boolean(s.config.sale), forSale = s => inStock(s) && !s.config.sale;
// Revisión: el código no se enseña ni sirve hasta que el admin aprueba la venta o pasan 12 horas.
const REVIEW_MS = 12 * 3600000;
const inReview = s => isHeld(s) && !s.config.sale.okAt && Date.now() < s.config.sale.at + REVIEW_MS;
const reviewLeft = s => { const m = Math.max(1, Math.ceil((s.config.sale.at + REVIEW_MS - Date.now()) / 60000)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };
function approveSale(s, how) {
  const v = s.config.sale; v.okAt = Date.now(); s.save(); s.log(`Venta a ${v.client} aprobada (${how}).`);
  sendFromAdmin(v.by, `✅ Venta aprobada: ${v.client}, número ${fmtPhone(s.config.phone)}. Ya puedes mandarle su código desde la app → Vender.`).catch(() => {});
}
setInterval(() => { for (const s of sessions.values()) if (isHeld(s) && !s.config.sale.okAt && !inReview(s)) approveSale(s, 'se cumplieron 12 horas'); }, 60000).unref();
const byAge = (a, b) => a.config.activation.createdAt - b.config.activation.createdAt;
const saleTicket = s => { const t = ticketOf(s), p = s.config.sale?.phone; return `<div class="log">${esc(t)}</div><button type="button" class="copy" data-t="${esc(t)}">Copiar para mandar al cliente</button>${p ? `<a class="btn ghost" style="margin-top:12px;width:100%" href="${esc(waLink(p, t))}" target="_blank" rel="noopener">Mandar por WhatsApp</a>` : ''}`; };
function releaseSale(s) { if (s.config.sale?.trial) s.config.activation.days = s.config.sale.fullDays; delete s.config.sale; s.config.client = ''; s.config.activation.code = newCode(); s.save(); }
app.get('/inventario', adminOnly, (req, res) => {
  const msg = req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : '';
  const all = [...sessions.values()].filter(s => s.config.activation);
  const avail = all.filter(forSale).sort(byAge), heldAll = all.filter(isHeld).sort((a, b) => b.config.sale.at - a.config.sale.at), review = heldAll.filter(inReview), held = heldAll.filter(s => !inReview(s));
  const adjust = s => `<details class="more"><summary>Ajustar la venta</summary><form method="post" action="/inventario/${s.id}/ajustar"><label>Nombre del cliente</label><input name="client" maxlength="60" required value="${esc(s.config.sale.client)}"><label>WhatsApp del cliente</label><input name="phone" inputmode="tel" maxlength="20" value="${esc(s.config.sale.phone)}"><label>Días de renta (0 = sin vencimiento)</label><input name="days" type="number" min="0" max="366" value="${esc(s.config.activation.days)}"><button class="ghost">Guardar cambios</button></form></details>`;
  const sold = all.filter(s => !inStock(s)).sort((a, b) => b.config.activation.usedAt - a.config.activation.usedAt);
  const availHtml = avail.map(s => { const a = s.config.activation;
    const ticket = ticketOf(s);
    return `<details class="stock" data-q="${esc((digits(s.config.phone) + ' ' + a.code).toLowerCase())}">
      <summary><span class="tx"><b>${esc(fmtPhone(s.config.phone))}</b><small>${a.days ? a.days + ' días de renta' : 'Sin vencimiento'}</small></span><span class="code">${esc(a.code)}</span>${chevron}</summary>
      <div><div class="log">${esc(ticket)}</div><button type="button" class="copy" data-t="${esc(ticket)}">Copiar para mandar al cliente</button>
      <details class="more"><summary>Dar prueba gratis de ${TRIAL_DAYS} días</summary><form method="post" action="/inventario/${s.id}/prueba"><label>Nombre del cliente</label><input name="client" maxlength="60" required><label>WhatsApp del cliente</label><input name="phone" inputmode="tel" maxlength="20" required placeholder="998 123 4567"><button>Dar prueba gratis</button></form></details>
      <form method="post" action="/inventario/${s.id}/codigo" class="inline"><button class="ghost">Nuevo código</button></form>
      <form method="post" action="/inventario/${s.id}/quitar" class="inline" onsubmit="return confirm('¿Quitar ${esc(fmtPhone(s.config.phone))} del inventario?')"><button class="danger">Quitar</button></form></div>
    </details>`; }).join('') || `<div class="empty">${icon('inventario')}<p>No hay números disponibles.<br>Toca “Agregar números”.</p></div>`;
  const soldHtml = sold.map(s => `<a class="card" href="/s/${s.id}">
      <h3>${esc(fmtPhone(s.config.phone) || s.label)}</h3>
      <p>Cliente: <b>${esc(s.config.client || s.config.owner || '—')}</b>${s.config.owner ? ' · usuario ' + esc(s.config.owner) : ''}${trialTag(s)}${s.config.sale ? '<br><small>Vendido por ' + esc(users.displayName(s.config.sale.by)) + '</small>' : ''}</p>
      <p><small>Activado ${new Date(s.config.activation.usedAt).toLocaleDateString('es-MX', { timeZone: 'America/Cancun', day: 'numeric', month: 'short', year: 'numeric' })} · Vence: ${fmtDate(s.config.expiresAt)}</small></p>
      <p>${connBadge(s)} ${rentalBadge(s)}</p>
    </a>`).join('') || '<p><small>Todavía no has vendido ninguno.</small></p>';
  res.send(page('Inventario · Multi Bot', `${topBar(req)}
  <a class="back" href="/">${backIcon}Todos los números</a>
  ${title('inventario', 'Inventario de eSIMs')}
  <p>Toca un número, copia su texto y mándaselo al cliente. Con eso entra y activa su bot.</p>
  ${msg}
  ${review.length ? `<h2 class="mt">Por revisar (${review.length})</h2><div class="lines">${review.map(s => { const v = s.config.sale; return `<details class="stock"${review.length === 1 || req.query.venta === s.id ? ' open' : ''}><summary><span class="tx"><b>${esc(v.client)}</b><small>${esc(fmtPhone(s.config.phone))} · lo vendió ${esc(users.displayName(v.by))}${trialTag(s)}</small><span class="badge warn">Se aprueba sola en ${reviewLeft(s)}</span></span>${chevron}</summary><div>
    <p>Vendido ${ago(v.at)} · ${s.config.activation.days ? s.config.activation.days + (isTrial(s) ? ' días de prueba gratis' : ' días de renta') : 'sin vencimiento'}${v.phone ? ` · <a href="${esc(waLink(v.phone, ''))}" target="_blank" rel="noopener">Escribirle al cliente</a>` : ''}</p>
    <form method="post" action="/inventario/${s.id}/aprobar"><button>Aprobar venta</button></form>
    ${adjust(s)}
    <form method="post" action="/inventario/${s.id}/liberar" onsubmit="return confirm('¿Rechazar esta venta? El número vuelve al inventario.')"><button class="danger">Rechazar venta</button></form></div></details>`; }).join('')}</div>` : ''}
  <details class="group add"${avail.length ? '' : ' open'}><summary><span class="ic">${icon('agregar')}</span><span class="tx"><b>Agregar números</b><small>Se genera un código para cada uno</small></span>${chevron}</summary>
    <form method="post" action="/inventario">
      <label>Números (uno por línea, 10 dígitos)</label>
      <textarea name="phones" rows="5" inputmode="tel" placeholder="998 123 4567&#10;998 765 4321" required></textarea>
      <label>Días de renta (cuentan desde que el cliente activa; 0 = sin vencimiento)</label>
      <input name="days" type="number" min="0" max="366" value="30">
      <button>Agregar y generar códigos</button>
    </form>
  </details>
  <h2 class="mt">Por vender (${avail.length})</h2>
  ${avail.length > 6 ? '<input class="find" id="find" type="search" placeholder="Buscar número o código" aria-label="Buscar número o código">' : ''}
  <div class="lines">${availHtml}</div>
  ${held.length ? `<h2 class="mt">Vendidos, por activar (${held.length})</h2><div class="lines">${held.map(s => `<details class="stock"><summary><span class="tx"><b>${esc(fmtPhone(s.config.phone))}</b><small>${esc(s.config.sale.client)} · ${s.config.sale.by === 'admin' ? 'lo diste tú' : 'lo vendió ' + esc(users.displayName(s.config.sale.by))}${trialTag(s)}</small></span>${chevron}</summary><div>${saleTicket(s)}${adjust(s)}
    <form method="post" action="/inventario/${s.id}/liberar" onsubmit="return confirm('¿Cancelar esta venta? El código actual deja de servir.')"><button class="danger">Cancelar venta</button></form></div></details>`).join('')}</div>` : ''}
  <details class="group"><summary><span class="ic">${icon('pagos')}</span><span class="tx"><b>Vendidos (${sold.length})</b><small>Clientes que ya activaron</small></span>${chevron}</summary><div class="cards pad">${soldHtml}</div></details>
  <script>(function(){var f=document.getElementById('find'),l=document.querySelectorAll('.stock');
    if(f)f.addEventListener('input',function(){var q=f.value.toLowerCase().trim(),d=q.replace(/\\D/g,'');l.forEach(function(x){var t=x.dataset.q;x.hidden=!(t.indexOf(q)>-1||(d.length>2&&d.length===q.replace(/[\\s-]/g,'').length&&t.indexOf(d)>-1));});});
    ${COPY_JS}})();</script>`));
});
const backToInv = (res, msg) => res.redirect('/inventario?msg=' + encodeURIComponent(msg));
app.post('/inventario', adminOnly, (req, res) => {
  const days = Math.max(0, Math.min(366, Number(req.body.days) || 0));
  const taken = new Set([...sessions.values()].map(s => users.phoneKey(s.config.phone)).filter(Boolean));
  let added = 0; const bad = [], dup = [];
  for (const raw of String(req.body.phones || '').split(/[\r\n,;]+/)) {
    if (!raw.trim()) continue;
    const p = users.phoneKey(raw);
    if (p.length < 10 || p.length > 13) { bad.push(raw.trim()); continue; }
    if (taken.has(p) || users.exists(p)) { dup.push(fmtPhone(p)); continue; }
    if (added >= 200) break;
    const id = crypto.randomBytes(4).toString('hex');
    const dir = path.join(SESS_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const s = new Session(dir, id);
    Object.assign(s.config, { name: fmtPhone(p), phone: p, client: '', owner: '', createdAt: Date.now(), expiresAt: 0, active: true,
      activation: { code: newCode(), days, phone: p, createdAt: Date.now(), usedAt: 0, usedBy: '' } });
    s.save(); sessions.set(id, s); taken.add(p); added++;
    s.log('Agregado al inventario.');
  }
  backToInv(res, `${added === 1 ? '1 número agregado' : added + ' números agregados'} con su código.` + (dup.length ? ` Ya existían: ${dup.join(', ')}.` : '') + (bad.length ? ` No parecen números válidos: ${bad.slice(0, 5).join(', ')}.` : ''));
});
const stockItem = (req, res) => { const s = sessions.get(req.params.id); if (!s || !inStock(s)) { backToInv(res, 'Ese número ya no está disponible.'); return null; } return s; };
app.post('/inventario/:id/codigo', adminOnly, (req, res) => {
  const s = stockItem(req, res); if (!s) return;
  s.config.activation.code = newCode(); s.save();
  backToInv(res, `Nuevo código para ${fmtPhone(s.config.phone)}: ${s.config.activation.code}. El anterior ya no sirve.`);
});
app.post('/inventario/:id/prueba', adminOnly, (req, res) => {
  const s = stockItem(req, res); if (!s) return;
  if (!forSale(s)) return backToInv(res, 'Ese número ya está vendido.');
  const client = String(req.body.client || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  let phone = digits(req.body.phone); if (phone.length === 10) phone = '52' + phone;
  if (!client || phone.length < 11 || phone.length > 15) return backToInv(res, 'Para la prueba gratis escribe el nombre y el WhatsApp del cliente.');
  if (hadTrial(phone)) return backToInv(res, 'Ese cliente ya tuvo su prueba gratis.');
  startSale(s, 'admin', client, phone, true); s.config.sale.okAt = Date.now(); s.save();
  s.log(`Prueba gratis de ${TRIAL_DAYS} días para ${client}.`);
  backToInv(res, `Prueba gratis lista para ${client}. Su código está abajo, en “Vendidos, por activar”. Los ${TRIAL_DAYS} días empiezan cuando lo active.`);
});
app.post('/inventario/:id/aprobar', adminOnly, (req, res) => {
  const s = stockItem(req, res); if (!s) return;
  if (!inReview(s)) return backToInv(res, 'Esa venta ya no está en revisión.');
  approveSale(s, 'por el admin');
  backToInv(res, `Venta a ${s.config.sale.client} aprobada. El vendedor ya puede mandar el código.`);
});
app.post('/inventario/:id/ajustar', adminOnly, (req, res) => {
  const s = stockItem(req, res); if (!s) return;
  if (!s.config.sale) return backToInv(res, 'Esa venta ya no existe.');
  const client = String(req.body.client || '').replace(/\s+/g, ' ').trim().slice(0, 60), days = Number(req.body.days);
  let phone = digits(req.body.phone); if (phone.length === 10) phone = '52' + phone;
  if (!client) return backToInv(res, 'No se guardó: falta el nombre del cliente.');
  if (phone && (phone.length < 11 || phone.length > 15)) return backToInv(res, 'No se guardó: el WhatsApp del cliente no parece válido.');
  if (!Number.isInteger(days) || days < 0 || days > 366 || String(req.body.days).trim() === '') return backToInv(res, 'No se guardó: los días van de 0 a 366.');
  Object.assign(s.config.sale, { client, phone }); s.config.client = client; s.config.activation.days = days; s.save(); s.log('Venta ajustada por el admin.');
  res.redirect('/inventario?venta=' + s.id + '&msg=' + encodeURIComponent('Cambios guardados.'));
});
app.post('/inventario/:id/liberar', adminOnly, (req, res) => {
  const s = stockItem(req, res); if (!s) return;
  const v = s.config.sale;
  if (v) { const review = inReview(s); releaseSale(s); s.log(`Venta a ${v.client} ${review ? 'rechazada' : 'cancelada'} por el admin.`); sendFromAdmin(v.by, `❌ El administrador ${review ? 'no aprobó' : 'canceló'} tu venta a ${v.client} (${fmtPhone(s.config.phone)}). Pregúntale el motivo.`).catch(() => {}); }
  backToInv(res, `${fmtPhone(s.config.phone)} volvió a estar a la venta con un código nuevo.`);
});
app.post('/inventario/:id/quitar', adminOnly, (req, res) => {
  const s = stockItem(req, res); if (!s) return;
  s.stopped = true; s.deleted = true;
  sessions.delete(s.id);
  fs.rmSync(s.dir, { recursive: true, force: true });
  backToInv(res, `${fmtPhone(s.config.phone)} quitado del inventario.`);
});

// ---- Vendedores: cada uno vende del inventario y ve solo sus ventas ----
const salesOf = u => [...sessions.values()].filter(s => s.config.sale?.by === u).sort((a, b) => b.config.sale.at - a.config.sale.at);
const thisMonth = ms => localNow(ms).day.slice(0, 7) === localNow().day.slice(0, 7);
const sellerOnly = (req, res, next) => req.isSeller ? next() : res.redirect(req.isAdmin ? '/inventario' : '/');
app.get('/vender', sellerOnly, (req, res) => {
  const mine = salesOf(req.user.username), held = mine.filter(inStock), stock = [...sessions.values()].filter(forSale).sort(byAge);
  const formHtml = `<section><h2>Nueva venta</h2>${stock.length ? `<p><small>Registra la venta cuando ya te pagaron, o marca la prueba gratis. El administrador la revisa y luego te sale el código, en máximo 12 horas.</small></p><form method="post" action="/vender">
    <label for="vn">Número</label><select id="vn" name="id">${stock.map(s => `<option value="${s.id}">${esc(fmtPhone(s.config.phone))} · ${s.config.activation.days ? s.config.activation.days + ' días' : 'sin vencimiento'}</option>`).join('')}</select>
    <label for="vc">Nombre del cliente</label><input id="vc" name="client" maxlength="60" required placeholder="Ana López">
    <label for="vp">WhatsApp del cliente (opcional)</label><input id="vp" name="phone" inputmode="tel" maxlength="20" placeholder="998 123 4567">
    <label class="chk"><input type="checkbox" name="trial" value="si"> Es prueba gratis de ${TRIAL_DAYS} días</label><p><small>Para la prueba el WhatsApp del cliente es obligatorio. Solo una por cliente.</small></p>
    <button>Registrar venta</button></form>` : `<div class="empty">${icon('inventario')}<p>No hay números disponibles.<br>Pídele más al administrador.</p></div>`}</section>`;
  const heldHtml = held.length ? `<h2 class="mt">Falta que activen (${held.length})</h2><div class="lines">${held.map(s => `<details class="stock"${req.query.nuevo === s.id ? ' open' : ''}><summary><span class="tx"><b>${esc(s.config.sale.client)}</b><small>${esc(fmtPhone(s.config.phone))} · ${ago(s.config.sale.at)}${trialTag(s)}</small><span class="badge ${inReview(s) ? 'warn' : 'ok'}">${inReview(s) ? 'En revisión' : 'Aprobada, manda el código'}</span></span>${chevron}</summary><div>${inReview(s) ? `<p>El administrador está revisando esta venta. El código sale en cuanto la apruebe, o en ${reviewLeft(s)} a más tardar.</p>` : saleTicket(s)}
    <form method="post" action="/vender/${s.id}/cancelar" onsubmit="return confirm('¿Cancelar esta venta? El código deja de servir y el número vuelve al inventario.')"><button class="danger">Cancelar venta</button></form></div></details>`).join('')}</div><script>(function(){${COPY_JS}})();</script>` : '';
  res.send(page('Vender · Multi Bot', `${topBar(req)}
  <p class="brand">${BRAND}</p><h1>Vender</h1>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <ul class="sum"><li><b>${stock.length}</b>Disponibles</li><li class="${held.length ? 'warn' : ''}"><b>${held.length}</b>Por activar</li><li class="ok"><b>${paidSales(mine)}</b>Ventas del mes</li></ul>
  ${req.query.nuevo ? heldHtml + formHtml : formHtml + heldHtml}`));
});
app.post('/vender', sellerOnly, (req, res) => {
  const back = (m, id) => res.redirect('/vender?msg=' + encodeURIComponent(m) + (id ? '&nuevo=' + id : ''));
  const s = sessions.get(String(req.body.id || '')), client = String(req.body.client || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!client) return back('Escribe el nombre del cliente.');
  if (!s || !forSale(s)) return back('Ese número ya se vendió. Elige otro.');
  let phone = digits(req.body.phone); if (phone.length === 10) phone = '52' + phone;
  if (phone && (phone.length < 11 || phone.length > 15)) return back('El WhatsApp del cliente no parece válido. Revísalo o déjalo vacío.');
  const trial = req.body.trial === 'si';
  if (trial && !phone) return back('Para la prueba gratis escribe el WhatsApp del cliente.');
  if (trial && hadTrial(phone)) return back('Ese cliente ya tuvo su prueba gratis.');
  startSale(s, req.user.username, client, phone, trial); s.save();
  s.log(`${trial ? 'Prueba gratis dada' : 'Vendido'} por ${req.user.username} a ${client}.`);
  sendFromAdmin(supportPhone(), `${trial ? '🎁' : '💰'} ${users.displayName(req.user.username)} ${trial ? `quiere dar ${TRIAL_DAYS} días de prueba gratis en` : 'vendió'} el ${fmtPhone(s.config.phone)} a ${client}.\nTienes 12 horas para revisarla en la app → Inventario. Si no haces nada, se aprueba sola.`).catch(() => {});
  back((trial ? 'Prueba gratis' : 'Venta') + ' registrada. Está en revisión: el código te sale aquí en máximo 12 horas.', s.id);
});
app.post('/vender/:id/cancelar', sellerOnly, (req, res) => {
  const s = sessions.get(req.params.id);
  if (!s || !isHeld(s) || s.config.sale.by !== req.user.username) return res.redirect('/vender?msg=' + encodeURIComponent('Esa venta ya no se puede cancelar.'));
  s.log(`Venta cancelada por ${req.user.username}.`); releaseSale(s);
  res.redirect('/vender?msg=' + encodeURIComponent('Venta cancelada. El número volvió al inventario.'));
});
app.get('/vender/clientes', sellerOnly, (req, res) => {
  const list = salesOf(req.user.username).filter(s => !inStock(s));
  res.send(page('Mis clientes · Multi Bot', `${topBar(req)}
  <h1>Mis clientes</h1><p>Los que ya activaron su bot. Para renovar o pausar, avísale al administrador.</p>
  ${list.length ? `<div class="lines">${list.map(s => { const [cls, t] = lineState(s), rent = rentalState(s); return `<div class="line">${signal(cls)}<span class="tx"><b>${esc(s.config.sale.client)}</b><small>${esc(fmtPhone(s.config.phone))}${trialTag(s)}</small><span class="st"><span class="badge ${cls}">${esc(t)}</span><span class="badge ${rent[0]}">${esc(rent[1])}</span></span></span>${s.config.sale.phone ? `<a class="btn ghost" href="${esc(waLink(s.config.sale.phone, ''))}" target="_blank" rel="noopener">Escribirle</a>` : ''}</div>`; }).join('')}</div>` : `<section><div class="empty">${icon('grupos')}<p>Todavía no tienes clientes activos.</p></div></section>`}`));
});
app.get('/vendedores', adminOnly, (req, res) => {
  const list = users.list().filter(u => u.seller), full = list.length >= users.MAX_SELLERS;
  res.send(page('Vendedores · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('persona', 'Vendedores')}<p>Venden de tu inventario y ven solo sus ventas. No ven tus conversaciones, tus claves ni tu configuración.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  <h2 class="mt">Tu equipo (${list.length} de ${users.MAX_SELLERS})</h2>
  ${list.length ? `<div class="lines">${list.map(u => { const v = salesOf(u.username), m = paidSales(v), p = '/usuarios/' + encodeURIComponent(u.username); return `<details class="stock"><summary><span class="tx"><b>${esc(u.name || u.username)}</b><small>${m} ${m === 1 ? 'venta' : 'ventas'} este mes · ${v.length} en total${u.active ? '' : ' · sin acceso'}</small></span>${chevron}</summary><div>
    <p>Entra con el <b>${esc(showPhone(u.username))}</b></p>
    ${v.length ? `<div class="log">${esc(v.slice(0, 50).map(s => `${fmtDate(s.config.sale.at)} · ${s.config.sale.client} · ${fmtPhone(s.config.phone)}${trialTag(s)} · ${inReview(s) ? 'en revisión' : inStock(s) ? 'por activar' : 'activo'}`).join('\n'))}</div>` : ''}
    <form method="post" action="${p}/password"><label>Contraseña nueva</label><input name="password" type="password" minlength="8" autocomplete="new-password" required><button class="ghost">Cambiar contraseña</button></form>
    <form method="post" action="${p}/toggle" class="inline"><button class="ghost">${u.active ? 'Quitar acceso' : 'Dar acceso'}</button></form>
    <form method="post" action="${p}/delete" class="inline" onsubmit="return confirm('¿Borrar a este vendedor? Sus ventas se conservan.')"><button class="danger">Borrar</button></form></div></details>`; }).join('')}</div>` : `<section><div class="empty">${icon('persona')}<p>Todavía no tienes vendedores.</p></div></section>`}
  ${full ? '<p>Ya tienes los 5. Borra uno para agregar otro.</p>' : `<section><h2>Agregar vendedor</h2><form method="post" action="/vendedores">
    <label for="n">Nombre</label><input id="n" name="name" maxlength="60" required placeholder="Juan Pérez">
    <label for="u">Su teléfono (con eso entra)</label><input id="u" name="username" inputmode="tel" required placeholder="998 123 4567">
    <label for="p">Contraseña (mínimo 8 caracteres)</label><input id="p" name="password" type="password" minlength="8" autocomplete="new-password" required>
    <button>Agregar vendedor</button></form></section>`}
  <p><small>Abren la app y entran con su teléfono y su contraseña.</small></p>`));
});
app.post('/vendedores', adminOnly, (req, res) => {
  const stockPhone = stockByPhone(req.body.username);
  const r = users.phoneKey(req.body.username).length < 10 || !users.looksLikePhone(req.body.username) ? { error: 'Escribe su teléfono a 10 dígitos.' } : stockPhone ? { error: 'Ese número está en tu inventario. Usa otro teléfono.' } : users.create(req.body.username, req.body.password, req.body.name, { seller: true });
  res.redirect('/vendedores?msg=' + encodeURIComponent(r.error || `Listo. ${users.displayName(r.username)} ya puede entrar con el ${showPhone(r.username)}.`));
});

// ---- Borrar de golpe los números sin WhatsApp vinculado (solo admin) ----
// Nunca entra aquí uno conectado o que solo está caído. Sí puede salir uno que se desvinculó a mano.
const unlinked = () => [...sessions.values()].filter(s => !s.isConnected && !s.connecting && !s.sock && !s.config.linkedAt && !s.needsRelink && !s.hasSession);
app.get('/limpiar', adminOnly, (req, res) => {
  const all = unlinked(), stock = all.filter(inStock), rest = all.filter(s => !inStock(s));
  const row = s => `<label class="grp"><input type="checkbox" name="ids" value="${esc(s.id)}"> <span><b>${esc(s.label)}</b><br><small>${esc(isHeld(s) ? 'VENDIDO a ' + s.config.sale.client + ', falta que active' : inStock(s) ? 'Código ' + s.config.activation.code : [s.config.client || (s.config.owner ? showPhone(users.displayName(s.config.owner)) : 'Sin cliente'), rentalState(s)[1]].join(' · '))}</small></span></label>`;
  const group = (t, d, list) => list.length ? `<section><h2>${t} (${list.length})</h2><p><small>${d}</small></p><button type="button" class="ghost all">Elegir todos estos</button><div class="grps">${list.map(row).join('')}</div></section>` : '';
  res.send(page('Borrar números sin vincular · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('eliminar', 'Borrar números')}<p>Solo salen los que no tienen un WhatsApp vinculado.</p>
  ${req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : ''}
  ${all.length ? `<p class="note">Borrar no se puede deshacer. Antes, <a href="/respaldo">descarga un respaldo</a>.</p>
  <form method="post" action="/limpiar" id="lf">
  ${group('En inventario, sin vender', 'Si borras uno, su código de activación deja de servir. Si ya le diste el código a un cliente, no lo borres.', stock)}
  ${group('Con cliente o creados a mano', 'Se borra también su configuración y sus respuestas.', rest)}
  <section><label for="lc">Para confirmar escribe BORRAR</label><input id="lc" name="confirmar" autocomplete="off" autocapitalize="characters" required><button class="danger" id="lb" disabled>Elige los números</button></section></form>
  <script>(function(){var f=document.getElementById('lf'),b=document.getElementById('lb');function n(){var c=f.querySelectorAll('[name=ids]:checked').length;b.disabled=!c;b.textContent=c?'Borrar '+c+(c===1?' número':' números'):'Elige los números';}
    f.addEventListener('change',n);f.addEventListener('click',function(e){if(!e.target.classList.contains('all'))return;var x=e.target.parentNode.querySelectorAll('[name=ids]'),on=[].some.call(x,function(i){return !i.checked;});x.forEach(function(i){i.checked=on;});e.target.textContent=on?'Quitar selección':'Elegir todos estos';n();});n();})();</script>` : `<section><div class="empty">${icon('lineas')}<p>No hay números sin vincular.</p></div></section>`}`));
});
app.post('/limpiar', adminOnly, (req, res) => {
  const back = m => res.redirect('/limpiar?msg=' + encodeURIComponent(m));
  if (String(req.body.confirmar || '').trim().toUpperCase() !== 'BORRAR') return back('No se borró nada: falta escribir BORRAR.');
  const ids = new Set([].concat(req.body.ids || []).map(String));
  let n = 0;
  for (const s of unlinked()) if (ids.has(s.id)) {          // se revisa otra vez por si alguno se vinculó mientras tanto
    s.stopped = true; s.deleted = true; clearTimeout(s.retryTimer);
    sessions.delete(s.id); fs.rmSync(s.dir, { recursive: true, force: true }); n++;
  }
  console.info(`[Multi Bot] Se borraron ${n} número(s) sin vincular.`);
  back(`${n === 1 ? '1 número borrado' : n + ' números borrados'}.` + (ids.size > n ? ` ${ids.size - n} no se borraron porque ya no estaban disponibles.` : ''));
});

// ---- Usuarios (solo admin) ----
app.get('/usuarios', adminOnly, (req, res) => {
  const msg = req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : '';
  const count = u => [...sessions.values()].filter(s => s.config.owner === u).length;
  const clients = users.list().filter(u => !u.seller), rows = clients.map(u => `<div class="card">
      <h3>${esc(u.name || u.username)}</h3>
      <p>Usuario: <b>${esc(u.username)}</b> · ${count(u.username)} número(s) · ${u.active ? '<span class="badge ok">Activo</span>' : '<span class="badge off">Desactivado</span>'}</p>
      <form method="post" action="/usuarios/${encodeURIComponent(u.username)}/password" class="row">
        <input name="password" type="password" minlength="8" placeholder="Nueva contraseña" autocomplete="new-password" required><button class="ghost">Cambiar</button></form>
      <form method="post" action="/usuarios/${encodeURIComponent(u.username)}/toggle" class="inline"><button class="ghost">${u.active ? 'Desactivar' : 'Activar'}</button></form>
      <form method="post" action="/usuarios/${encodeURIComponent(u.username)}/delete" class="inline" onsubmit="return confirm('¿Borrar al usuario ${esc(u.username)}? Sus números quedan contigo (admin).')"><button class="danger">Borrar</button></form>
    </div>`).join('') || '<p><small>Todavía no hay usuarios.</small></p>';
  res.send(page('Usuarios · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>
  ${title('grupos', 'Usuarios')}<p>Cada usuario entra con su propio login y solo ve los números que le asignes (en la sección “Renta” de cada número).</p>
  ${msg}
  <section><h2>Crear usuario</h2>
    <form method="post" action="/usuarios">
      <label>Nombre (para identificarlo)</label><input name="name" placeholder="Ej. Juan Pérez">
      <label>Usuario (para entrar)</label><input name="username" autocapitalize="none" placeholder="ej. juanperez" required>
      <label>Contraseña (mínimo 8 caracteres)</label><input name="password" type="password" minlength="8" autocomplete="new-password" required>
      <label>Asignarle estos números (opcional)</label>
      <div class="grps">${[...sessions.values()].map(s => `<label class="grp"><input type="checkbox" name="sessions" value="${esc(s.id)}"> ${esc(s.label)}${s.config.owner ? ' <small>(' + esc(s.config.owner) + ')</small>' : ''}</label>`).join('') || '<small>No hay números.</small>'}</div>
      <button>Crear usuario</button>
    </form>
  </section>
  <section><h2>Usuarios (${clients.length})</h2><div class="cards">${rows}</div></section>`));
});
const backToUsers = (res, msg, seller = false) => res.redirect((seller ? '/vendedores' : '/usuarios') + '?msg=' + encodeURIComponent(msg));
app.post('/usuarios', adminOnly, (req, res) => {
  const r = users.create(req.body.username, req.body.password, req.body.name);
  if (r.error) return backToUsers(res, 'Error: ' + r.error);
  for (const id of [].concat(req.body.sessions || [])) {
    const s = sessions.get(String(id));
    if (s) { s.config.owner = r.username; s.save(); s.log(`Asignado al usuario ${r.username}.`); }
  }
  backToUsers(res, `Usuario ${r.username} creado.`);
});
app.post('/usuarios/:u/password', adminOnly, (req, res) => {
  const r = users.setPassword(req.params.u, req.body.password);
  backToUsers(res, r.error ? 'Error: ' + r.error : `Contraseña de ${req.params.u} cambiada. Sus sesiones abiertas se cerraron.`, users.isSeller(req.params.u));
});
app.post('/usuarios/:u/toggle', adminOnly, (req, res) => {
  const u = users.list().find(x => x.username === req.params.u);
  if (!u) return backToUsers(res, 'Error: No existe ese usuario.');
  users.update(u.username, { active: !u.active });
  backToUsers(res, u.active ? `${u.username} desactivado: ya no puede entrar.` : `${u.username} activado.`, u.seller);
});
app.post('/usuarios/:u/delete', adminOnly, (req, res) => {
  const seller = users.isSeller(req.params.u), r = users.remove(req.params.u);
  if (r.error) return backToUsers(res, 'Error: ' + r.error);
  for (const s of sessions.values()) if (s.config.owner === req.params.u) { s.config.owner = ''; s.save(); }
  backToUsers(res, seller ? `Vendedor ${req.params.u} borrado. Sus ventas se conservan.` : `Usuario ${req.params.u} borrado. Sus números quedaron contigo.`, seller);
});

// ---- Mi contraseña (clientes) ----
app.get('/cuenta', (req, res) => {
  const msg = req.query.msg ? `<p role="status">${esc(String(req.query.msg))}</p>` : '';
  res.send(page('Mi cuenta · Multi Bot', `${topBar(req)}
  <a class="back" href="/mas">${backIcon}Más</a>${title('clave', 'Mi contraseña')}${msg}
  <section style="max-width:460px">${req.isAdmin
    ? '<p>La contraseña del admin se cambia en Render → Environment → <b>ADMIN_PASSWORD</b>. Al cambiarla se cierran las sesiones del admin.</p>'
    : `<form method="post" action="/cuenta">
        <label>Contraseña actual</label><input name="current" type="password" autocomplete="current-password" required>
        <label>Nueva contraseña (mínimo 8 caracteres)</label><input name="password" type="password" minlength="8" autocomplete="new-password" required>
        <button>Cambiar contraseña</button></form>`}
  </section>`));
});
app.post('/cuenta', (req, res) => {
  if (req.isAdmin) return res.redirect('/cuenta');
  if (!users.checkLogin(req.user.username, req.body.current || '')) return res.redirect('/cuenta?msg=' + encodeURIComponent('La contraseña actual no es correcta.'));
  const r = users.setPassword(req.user.username, req.body.password);
  if (r.error) return res.redirect('/cuenta?msg=' + encodeURIComponent(r.error));
  users.setSessionCookie(req, res, req.user.username);   // sigue dentro con la nueva contraseña
  res.redirect('/cuenta?msg=' + encodeURIComponent('Listo, contraseña cambiada.'));
});

app.listen(PORT, '0.0.0.0', () => console.log(`Panel disponible en puerto ${PORT} · ${sessions.size} número(s)`));
