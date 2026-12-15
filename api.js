// API privada para el conector de Absolute IA: leer historial y preguntas sin respuesta, y enseñar respuestas.
// Se activa con BOT_API_TOKEN (32+ caracteres) en Render. No puede mandar mensajes de WhatsApp.
// Solo muestra los números que tienen el historial activado en el panel.
const crypto = require('crypto');
const express = require('express');

const hash = s => crypto.createHash('sha256').update(String(s)).digest();

function createApi(sessions, token = (process.env.BOT_API_TOKEN || '').trim()) {
  const api = express.Router();
  if (token.length < 32) {
    if (token) console.warn('[API] BOT_API_TOKEN necesita al menos 32 caracteres: la API queda apagada.');
    api.use((req, res) => res.status(404).json({ error: 'No disponible.' }));
    return api;
  }
  api.use((req, res, next) => {
    const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!crypto.timingSafeEqual(hash(given), hash(token))) return res.status(401).json({ error: 'Token inválido.' });
    next();
  });
  api.use(express.json({ limit: '50kb' }));
  const visible = () => [...sessions.values()].filter(s => s.config.historyEnabled && !s.deleted);
  const find = (req, res) => {
    const s = visible().find(x => x.id === req.params.id);
    if (!s) res.status(404).json({ error: 'Ese número no existe o tiene el historial apagado.' });
    return s;
  };
  const who = r => r.me ? 'bot' : String(r.from || '').split('@')[0];
  const iso = t => new Date(t).toISOString();

  api.get('/numeros', (req, res) => res.json({
    numeros: visible().map(s => ({ id: s.id, nombre: s.label, conectado: s.isConnected, preguntas_sin_respuesta: s.pending.length }))
  }));
  api.get('/numeros/:id/historial', (req, res) => {
    const s = find(req, res); if (!s) return;
    const limit = Math.min(200, Math.max(1, Number(req.query.limite) || 50));
    const low = String(req.query.buscar || '').trim().toLowerCase();
    const gname = jid => s.groupList.find(g => g.id === jid)?.subject || jid.split('@')[0];
    let rows = s.history.read();
    if (low) rows = rows.filter(r => [r.text, r.name, r.chat, r.from].join(' ').toLowerCase().includes(low));
    res.json({ mensajes: rows.slice(-limit).map(r => ({
      fecha: iso(r.at), chat: gname(r.chat), grupo: r.chat.endsWith('@g.us'), de: who(r), nombre: r.name || '', tipo: r.kind || 'texto', texto: r.text
    })) });
  });
  api.get('/numeros/:id/pendientes', (req, res) => {
    const s = find(req, res); if (!s) return;
    res.json({ pendientes: s.pendingSorted().map(p => ({ id: p.id, pregunta: p.q, veces: p.count, ultima_vez: iso(p.at), numeros: p.who })) });
  });
  api.get('/numeros/:id/conocimiento', (req, res) => {
    const s = find(req, res); if (!s) return;
    res.json({
      propias: s.config.autoReplyRules.map(r => ({ id: r.id, palabras: r.match, respuesta: r.reply })),
      archivo: s.knowledge().map(r => ({ palabras: r.match, respuesta: r.reply }))
    });
  });
  api.post('/numeros/:id/ensenar', (req, res) => {
    const s = find(req, res); if (!s) return;
    const b = req.body || {};
    const r = s.addRule(b.palabras, b.respuesta);
    if (r.error) return res.status(400).json({ error: r.error });
    if (b.pendiente_id) s.dismissPending(String(b.pendiente_id));
    s.log(`Conocimiento: respuesta agregada por el conector (“${r.rule.match}”).`);
    res.json({ ok: true, id: r.rule.id, palabras: r.rule.match, respuesta: r.rule.reply, pendientes_restantes: s.pending.length });
  });
  return api;
}
module.exports = { createApi };
