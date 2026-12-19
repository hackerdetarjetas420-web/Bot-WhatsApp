// IA del bot: contesta lo que no está en el conocimiento y pasa a texto las notas de voz.
// En Render → Environment pon UNA de estas claves:
//   GROQ_API_KEY    texto y audio (recomendada)
//   OPENAI_API_KEY  se usa solo si no hay clave de Groq
// Opcionales: IA_MODEL (modelo de texto), IA_AUDIO_MODEL (modelo de audio), IA_PROMPT (instrucciones base).
// Sin clave, askAI y transcribe devuelven null y el bot sigue funcionando con su conocimiento.
const DEFAULT_PROMPT = process.env.IA_PROMPT ||
  'Eres un asistente de atención al cliente por WhatsApp. Responde en español, ' +
  'breve y claro (máximo 4 líneas), con buena onda. No inventes datos del negocio ' +
  '(precios, dirección, horarios, teléfonos): si no los sabes, di que con gusto los ' +
  'confirmas y sugiere dejar su pregunta. Para temas generales sí responde directo.';

// Va siempre, aunque se cambie IA_PROMPT: la IA no puede comprometer al negocio con datos inventados.
const RULE = 'REGLA OBLIGATORIA: plazos, precios, promociones, garantías, horarios, direcciones y disponibilidad solo se dicen si vienen en la información del negocio. ' +
  'Si no vienen, NO des números ni rangos aproximados: di que depende de cada caso y ofrece que alguien lo confirme o agendar una cita. Si en la información hay un dato que responde, úsalo tal cual.';

function provider() {
  const { GROQ_API_KEY, OPENAI_API_KEY, OPENAI_MODEL, IA_MODEL, IA_AUDIO_MODEL } = process.env;
  if (GROQ_API_KEY) return { name: 'Groq', key: GROQ_API_KEY.trim(), base: 'https://api.groq.com/openai/v1', model: IA_MODEL || 'openai/gpt-oss-120b', audio: IA_AUDIO_MODEL || 'whisper-large-v3-turbo' };
  if (OPENAI_API_KEY) return { name: 'OpenAI', key: OPENAI_API_KEY.trim(), base: 'https://api.openai.com/v1', model: IA_MODEL || OPENAI_MODEL || 'gpt-4o-mini', audio: IA_AUDIO_MODEL || 'whisper-1' };
  return null;
}
const ready = () => Boolean(provider());

async function call(p, url, options, what) {
  try {
    const res = await fetch(p.base + url, { ...options, headers: { Authorization: 'Bearer ' + p.key, ...options.headers }, signal: AbortSignal.timeout(25000) });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      console.error(`[IA] ${p.name} (${what}) respondió HTTP ${res.status}${res.status === 401 ? ': la clave no es válida' : res.status === 429 ? ': se llegó al límite de uso' : ''} ${t.slice(0, 200)}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.error(`[IA] Error al consultar ${p.name} (${what}): ` + (e?.message || e));
    return null;
  }
}

// context: datos del negocio · history: mensajes anteriores [{ role, content }]
async function askAI(userText, { context = '', history = [], system: fixed = '' } = {}) {
  const p = provider();
  if (!p || !userText) return null;
  const system = fixed ? fixed : context ? (DEFAULT_PROMPT + '\n\n' + RULE + '\n\nInformación del negocio (única fuente para sus datos):\n' + context) : DEFAULT_PROMPT + '\n\n' + RULE;
  const body = {
    model: p.model, temperature: 0.4,
    messages: [{ role: 'system', content: system }, ...history, { role: 'user', content: String(userText).slice(0, 1500) }]
  };
  if (p.name === 'Groq') { body.max_completion_tokens = 1200; if (/gpt-oss/.test(p.model)) body.reasoning_effort = 'low'; }  // los tokens de razonamiento también cuentan
  else body.max_tokens = 400;
  const data = await call(p, '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 'texto');
  return data?.choices?.[0]?.message?.content?.trim() || null;
}

// Frases que el modelo suele inventar cuando el audio viene en silencio.
const GHOST = /^(subt[ií]tulos? (por|realizados|creados)|gracias por ver (el|este) v[ií]deo|amara\.org|suscr[ií]bete)/i;
async function transcribe(buffer, mimetype = 'audio/ogg') {
  const p = provider();
  if (!p || !buffer?.length || buffer.length > 20 * 1024 * 1024) return null;
  const type = String(mimetype).split(';')[0].trim().toLowerCase();
  const ext = { 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/flac': 'flac' }[type] || 'ogg';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), 'audio.' + ext);
  form.append('model', p.audio);
  form.append('language', 'es');
  form.append('response_format', 'json');
  const data = await call(p, '/audio/transcriptions', { method: 'POST', body: form }, 'audio');
  const text = String(data?.text || '').replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]{2}/u.test(text) && !GHOST.test(text) ? text.slice(0, 1500) : null;
}

module.exports = { RULE, askAI, transcribe, ready };
