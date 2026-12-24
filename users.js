// Usuarios del panel: un admin (contraseña en ADMIN_PASSWORD) y clientes que crea el admin.
// - Las contraseñas se guardan con scrypt + sal (nunca en texto plano) en DATA_DIR/users.json.
// - La sesión es una cookie firmada con HMAC; el secreto vive en DATA_DIR/auth-secret.txt
//   para que los logins sobrevivan a los reinicios del servidor.
// - Cambiar la contraseña o desactivar a un usuario cierra sus sesiones abiertas.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COOKIE = 'mb_sess';
const SESSION_DAYS = 30;
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

let usersFile = null;
let secret = null;
let adminPassword = '';
let users = {};               // username -> { name, salt, hash, ver, active, createdAt }

function init(dataDir, adminPass) {
  adminPassword = String(adminPass || '');
  usersFile = path.join(dataDir, 'users.json');
  const secretFile = path.join(dataDir, 'auth-secret.txt');
  try { secret = fs.readFileSync(secretFile, 'utf8').trim(); } catch {}
  if (!secret) { secret = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(secretFile, secret, { mode: 0o600 }); }
  try { users = JSON.parse(fs.readFileSync(usersFile, 'utf8')) || {}; } catch { users = {}; }
}
const save = () => {
  const tmp = usersFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, usersFile);
};

const hashPass = (pass, salt) => crypto.scryptSync(String(pass), salt, 64).toString('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// Un número de teléfono también sirve como usuario: "+52 998 123 4567", "529981234567" y "9981234567" son el mismo.
function phoneKey(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
  return d;
}
const looksLikePhone = v => /^[\d\s+().-]+$/.test(String(v || '').trim()) && phoneKey(v).length >= 8;
const normalize = u => looksLikePhone(u) ? phoneKey(u) : String(u || '').trim().toLowerCase();

// ---- Gestión de clientes (solo el admin) ----
function list() {
  return Object.entries(users).map(([username, u]) => ({ username, name: u.name || '', active: u.active !== false, seller: u.seller === true, createdAt: u.createdAt || 0 }))
    .sort((a, b) => a.username.localeCompare(b.username));
}
function exists(username) { return Object.prototype.hasOwnProperty.call(users, normalize(username)); }
function validatePassword(p) { return String(p || '').length >= 8 ? null : 'La contraseña debe tener al menos 8 caracteres.'; }

// Vendedores: venden números del inventario y ven solo sus ventas. Nunca son admin.
const MAX_SELLERS = 5;
const isSeller = username => users[normalize(username)]?.seller === true;
function create(username, password, name, { seller = false } = {}) {
  const u = normalize(username);
  if (!USERNAME_RE.test(u)) return { error: 'Usuario inválido: de 3 a 32 caracteres (letras, números, punto, guion) o un número de teléfono.' };
  if (u === 'admin') return { error: '"admin" está reservado para ti.' };
  if (exists(u)) return { error: 'Ese usuario ya existe.' };
  if (seller && list().filter(x => x.seller).length >= MAX_SELLERS) return { error: `Ya tienes ${MAX_SELLERS} vendedores. Borra uno para agregar otro.` };
  const bad = validatePassword(password); if (bad) return { error: bad };
  const salt = crypto.randomBytes(16).toString('hex');
  users[u] = { name: String(name || '').trim().slice(0, 60), salt, hash: hashPass(password, salt), ver: 1, active: true, createdAt: Date.now(), ...(seller ? { seller: true } : {}) };
  save();
  return { ok: true, username: u };
}
function setPassword(username, password) {
  const u = users[normalize(username)]; if (!u) return { error: 'No existe ese usuario.' };
  const bad = validatePassword(password); if (bad) return { error: bad };
  u.salt = crypto.randomBytes(16).toString('hex');
  u.hash = hashPass(password, u.salt);
  u.ver = (u.ver || 1) + 1;           // cierra sus sesiones abiertas
  save();
  return { ok: true };
}
function update(username, { name, active }) {
  const u = users[normalize(username)]; if (!u) return { error: 'No existe ese usuario.' };
  if (name !== undefined) u.name = String(name).trim().slice(0, 60);
  if (active !== undefined && u.active !== active) { u.active = active; u.ver = (u.ver || 1) + 1; }
  save();
  return { ok: true };
}
function remove(username) {
  const u = normalize(username);
  if (!users[u]) return { error: 'No existe ese usuario.' };
  delete users[u]; save();
  return { ok: true };
}
function displayName(username) { const u = users[normalize(username)]; return u ? (u.name || username) : username; }

// ---- Login ----
function checkLogin(username, password) {
  const name = normalize(username);
  if (name === 'admin') return adminPassword && safeEq(password, adminPassword) ? { username: 'admin', role: 'admin' } : null;
  const u = users[name];
  if (!u) { hashPass(password, 'x'.repeat(32)); return null; }   // mismo tiempo de respuesta exista o no
  if (u.active === false) return null;
  return safeEq(hashPass(password, u.salt), u.hash) ? { username: name, role: u.seller ? 'seller' : 'client' } : null;
}

// Versión de sesión: si cambia (nueva contraseña, cuenta desactivada), la cookie deja de valer.
function sessionVersion(username) {
  if (username === 'admin') return crypto.createHash('sha256').update('admin:' + adminPassword).digest('hex').slice(0, 12);
  const u = users[username];
  return u && u.active !== false ? String(u.ver || 1) : null;
}
const sign = data => crypto.createHmac('sha256', secret).update(data).digest('base64url');

function makeToken(username) {
  const exp = Date.now() + SESSION_DAYS * 86400 * 1000;
  const data = [Buffer.from(username).toString('base64url'), exp, sessionVersion(username)].join('.');
  return data + '.' + sign(data);
}
function readToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 4) return null;
  const [userB64, exp, ver, sig] = parts;
  if (!safeEq(sig, sign([userB64, exp, ver].join('.')))) return null;
  if (!(Number(exp) > Date.now())) return null;
  const username = Buffer.from(userB64, 'base64url').toString();
  const current = sessionVersion(username);
  if (!current || current !== ver) return null;
  return { username, role: username === 'admin' ? 'admin' : isSeller(username) ? 'seller' : 'client' };
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function userFromRequest(req) { return readToken(parseCookies(req.headers.cookie)[COOKIE]); }

function setSessionCookie(req, res, username) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${makeToken(username)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`);
}
function clearSessionCookie(res) { res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`); }

// Freno simple contra adivinar contraseñas: 8 intentos fallidos por IP cada 15 minutos.
const fails = new Map();
function tooManyAttempts(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.since > 15 * 60 * 1000) return false;
  return f.count >= 8;
}
function noteFailure(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.since > 15 * 60 * 1000) fails.set(ip, { count: 1, since: Date.now() });
  else f.count++;
}
function clearFailures(ip) { fails.delete(ip); }

module.exports = {
  init, list, exists, phoneKey, looksLikePhone, userCount: () => list().filter(x => !x.seller).length, sellerCount: () => list().filter(x => x.seller).length, isSeller, MAX_SELLERS, create, setPassword, update, remove, displayName,
  checkLogin, userFromRequest, setSessionCookie, clearSessionCookie,
  tooManyAttempts, noteFailure, clearFailures
};
