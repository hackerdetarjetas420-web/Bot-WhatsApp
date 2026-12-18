// Respaldo con IA de OpenAI.
// Cuando el bot NO encuentra respuesta en tu conocimiento (.txt), le pregunta a
// OpenAI y usa su respuesta.
//
// Para activarlo, en Render agrega la variable de entorno:
//   OPENAI_API_KEY = tu api key (empieza con sk-...)
// Opcionales:
//   OPENAI_MODEL   = modelo a usar (por defecto gpt-4o-mini)
//   IA_PROMPT      = instrucciones base para el asistente
//
// Si no hay OPENAI_API_KEY, askAI devuelve null y el bot sigue igual que antes.

const DEFAULT_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

const DEFAULT_PROMPT = process.env.IA_PROMPT ||
  'Eres un asistente de atención al cliente por WhatsApp. Responde en español, ' +
  'breve y claro (máximo 4 líneas), con buena onda. No inventes datos del negocio ' +
  '(precios, dirección, horarios, teléfonos): si no los sabes, di que con gusto los ' +
  'confirmas y sugiere dejar su pregunta. Para temas generales sí responde directo.';

// context: datos del negocio · history: mensajes anteriores [{ role, content }]
async function askAI(userText, { context = '', history = [] } = {}) {
  const key = process.env.OPENAI_API_KEY;
  if (!key || !userText) return null;

  const system = context ? (DEFAULT_PROMPT + '\n\nInformación del negocio (única fuente para sus datos):\n' + context) : DEFAULT_PROMPT;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: DEFAULT_MODEL,
        temperature: 0.4,
        max_tokens: 400,
        messages: [
          { role: 'system', content: system },
          ...history,
          { role: 'user', content: String(userText).slice(0, 1500) }
        ]
      }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('[IA] OpenAI respondió HTTP ' + res.status + ' ' + errText.slice(0, 300));
      return null;
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch (e) {
    console.error('[IA] Error al consultar OpenAI: ' + (e?.message || e));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { askAI };
