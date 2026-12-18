// Enlace de la pasarela de pago del admin. Si está vacío, el botón "Pagar" no aparece.
const fs = require('fs');
const path = require('path');
let file = null, link = '';

function init(dataDir) {
  file = path.join(dataDir, 'pagos.json');
  try { link = String(JSON.parse(fs.readFileSync(file, 'utf8')).link || ''); } catch { link = ''; }
}
function setLink(raw) {
  let u = String(raw || '').trim();
  if (u) {
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    let p; try { p = new URL(u); } catch { return { error: 'Ese enlace no es válido.' }; }
    if (p.protocol !== 'https:' || !p.hostname.includes('.') || p.username || u.length > 1000) return { error: 'Pega el enlace completo de tu pasarela; debe empezar con https://' };
    u = p.href;
  }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ link: u })); fs.renameSync(tmp, file);
  link = u;
  return { ok: true };
}
module.exports = { init, setLink, link: () => link };
