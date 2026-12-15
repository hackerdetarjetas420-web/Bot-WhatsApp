// Historial completo de mensajes de un número: un mensaje por línea (JSONL), en disco.
// Al llegar al tope de tamaño, el archivo actual pasa a ".1" y empieza uno nuevo.
const fs = require('fs');

const MAX_BYTES = 50 * 1024 * 1024;   // 50 MB por archivo (máximo 2 archivos por número)
const TAIL_BYTES = 2 * 1024 * 1024;   // para el panel y el contexto basta con leer el final
const MAX_IDS = 5000;

class Historial {
  constructor(file, maxBytes = MAX_BYTES) {
    this.file = file; this.maxBytes = maxBytes;
    this.ids = new Set();             // evita guardar dos veces el mismo mensaje
    for (const r of this.read()) this.remember(r);
  }
  key(r) { return r.id ? r.chat + ':' + r.id : ''; }
  remember(r) {
    const k = this.key(r); if (!k) return;
    this.ids.add(k);
    if (this.ids.size > MAX_IDS) this.ids.delete(this.ids.values().next().value);
  }
  add(r) {
    const k = this.key(r);
    if (k && this.ids.has(k)) return false;
    try { if (fs.existsSync(this.file) && fs.statSync(this.file).size > this.maxBytes) fs.renameSync(this.file, this.file + '.1'); } catch {}
    fs.appendFileSync(this.file, JSON.stringify(r) + '\n', { mode: 0o600 });
    this.remember(r);
    return true;
  }
  // Mensajes más recientes, del más viejo al más nuevo.
  read() {
    let fd;
    try {
      fd = fs.openSync(this.file, 'r');
      const size = fs.fstatSync(fd).size, start = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split('\n');
      if (start > 0) lines.shift();   // la primera línea puede venir cortada
      return lines.filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  chat(jid, n = 10) { return this.read().filter(r => r.chat === jid).slice(-n); }
  clear() { for (const f of [this.file, this.file + '.1']) fs.rmSync(f, { force: true }); this.ids.clear(); }
}

module.exports = { Historial };
