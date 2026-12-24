// Video de "cómo se usa": lo sube el admin y lo ven todos los que entran al panel. Se guarda en el disco, uno solo a la vez.
const fs = require('fs');
const path = require('path');

const TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
const MAX = 150 * 1024 * 1024;
let dir = null, info = null, busy = false;

const metaFile = () => path.join(dir, 'tutorial.json');
const videoPath = v => path.join(dir, 'tutorial-' + v.at + '.' + v.ext);
const clean = keep => { for (const f of fs.readdirSync(dir)) if (/^tutorial-\d+\.(mp4|mov|webm|part)$/.test(f) && f !== keep) fs.rmSync(path.join(dir, f), { force: true }); };
function init(dataDir) {
  dir = dataDir; info = null;
  try { const v = JSON.parse(fs.readFileSync(metaFile(), 'utf8')); if (Number.isInteger(v.at) && Object.values(TYPES).includes(v.ext) && fs.existsSync(videoPath(v))) info = v; } catch {}
  try { clean(info ? path.basename(videoPath(info)) : ''); } catch {}
}
// Se escribe directo al disco conforme llega. El video anterior solo se quita cuando el nuevo ya quedó completo.
function save(req, done) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase(), ext = Object.hasOwn(TYPES, type) ? TYPES[type] : '';
  const fail = (code, text) => { req.resume(); done(code, text); };
  if (!ext) return fail(400, 'Ese archivo no es un video MP4, MOV o WEBM.');
  if (Number(req.headers['content-length'] || 0) > MAX) return fail(413, 'El video pesa más de 150 MB. Usa uno más corto.');
  if (busy) return fail(409, 'Ya se está subiendo un video. Espera a que termine.');
  busy = true;
  const at = Date.now(), part = path.join(dir, 'tutorial-' + at + '.part'), out = fs.createWriteStream(part, { mode: 0o600 });
  let size = 0, ended = false, head = Buffer.alloc(0);
  const end = (code, text) => { if (ended) return; ended = true; busy = false; if (code !== 200) { out.destroy(); fs.rm(part, { force: true }, () => {}); } done(code, text); };
  req.on('data', b => { size += b.length; if (head.length < 12) head = Buffer.concat([head, b]).subarray(0, 12); if (size > MAX && !ended) { req.unpipe(out); req.resume(); end(413, 'El video pesa más de 150 MB. Usa uno más corto.'); } });
  req.on('aborted', () => end(400, 'Se cortó la subida.'));
  req.on('error', () => end(400, 'Se cortó la subida.'));
  out.on('error', () => { req.resume(); end(500, 'No se pudo guardar. Puede que el disco esté lleno.'); });
  out.on('finish', () => {
    if (ended) return;
    const ok = ext === 'webm' ? head.subarray(0, 4).toString('hex') === '1a45dfa3' : head.subarray(4, 8).toString('latin1') === 'ftyp';
    if (!ok) return end(400, 'Ese archivo no es un video válido.');
    try {
      const v = { at, ext, size };
      fs.renameSync(part, videoPath(v)); fs.writeFileSync(metaFile(), JSON.stringify(v)); info = v; clean(path.basename(videoPath(v)));
      end(200, 'Listo, ya se puede ver.');
    } catch { end(500, 'No se pudo guardar el video.'); }
  });
  req.pipe(out);
}
// Safari pide el video por partes (Range); sin eso no lo reproduce.
function send(req, res) {
  if (!info) return res.status(404).send('Todavía no hay video.');
  const file = videoPath(info), size = fs.statSync(file).size, m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  res.setHeader('Content-Type', info.ext === 'webm' ? 'video/webm' : 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, max-age=86400');
  let start = 0, last = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) last = Math.min(last, Number(m[2])); } else start = Math.max(0, size - Number(m[2]));
    if (start > last) { res.setHeader('Content-Range', 'bytes */' + size); return res.status(416).send(''); }
    res.status(206); res.setHeader('Content-Range', `bytes ${start}-${last}/${size}`);
  }
  res.setHeader('Content-Length', last - start + 1);
  const s = fs.createReadStream(file, { start, end: last }); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res);
}
function remove() { info = null; fs.rmSync(metaFile(), { force: true }); clean(''); }
module.exports = { init, save, send, remove, info: () => info };
