// Respaldo con IA de código abierto (Groq).
// Cuando el bot NO encuentra respuesta en tu conocimiento (.txt), le pregunta a
// un modelo abierto (Llama/Qwen) a través de Groq y usa su respuesta.
//
// Para activarlo, en Render agrega la variable de entorno:
//   GROQ_API_KEY   = tu api key (empieza con gsk_...)
// Opcionales:
//   GROQ_MODEL     = modelo a usar (por defecto llama-3.3-70b-versatile)
//   IA_PROMPT      = instrucciones base para el asistente
//
// Si no hay GROQ_API_KEY, askAI devuelve null y el bot sigue igual que antes.

const DEFAULT_MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

const DEFAULT_PROMPT = process.env.IA_PROMPT ||
  'Eres un asistente de atención al cliente por WhatsApp. Responde en español, ' +
  'breve y claro (máximo 4 líneas), con buena onda. No inventes datos del negocio ' +
  '(precios, dirección, horarios, teléfonos): si no los sabes, di que con gusto los ' +
  'confirmas y sugiere dejar su pregunta. Para temas generales sí responde directo.';

async function askAI(userText, extraPrompt = '') {
  const key = process.env.GROQ_API_KEY;
  if (!key || !userText) return null;

  const system = extraPrompt ? (DEFAULT_PROMPT + '\n' + extraPrompt) : DEFAULT_PROMPT;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: DEFAULT_MODEL,
        temperature: 0.4,
        max_tokens: 400,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: String(userText).slice(0, 1500) }
        ]
      }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) { console.error('[IA] Groq respondió HTTP ' + res.status); return null; }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch (e) {
    console.error('[IA] Error al consultar Groq: ' + (e?.message || e));
    return null;
  }
}

module.exports = { askAI };
