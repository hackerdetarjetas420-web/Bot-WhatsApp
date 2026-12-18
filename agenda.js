// Citas y pedidos por WhatsApp: el bot pregunta paso a paso, confirma y lo deja en la agenda del dueño.
const STEPS = {
  cita: [['name', '¿A nombre de quién?'], ['what', '¿Qué servicio necesitas?'], ['when', '¿Qué día y a qué hora te acomoda?']],
  pedido: [['name', '¿A nombre de quién?'], ['what', '¿Qué vas a pedir? Dime producto y cantidad.'], ['place', '¿A domicilio o pasas a recoger? Si es a domicilio, mándame la dirección.']]
};
const LABELS = { name: 'Nombre', what: 'Pide', when: 'Cuándo', place: 'Entrega' };
const MODES = { cita: 'Citas', pedido: 'Pedidos', ambos: 'Citas y pedidos' };
const plain = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

const CITA = /\b(agendar|agendame|agenda(r)?me|reservar|apartar|(quiero|quisiera|necesito|hacer|sacar|me das?|me gustaria|puedo) .*(cita|reservacion|reserva|turno))\b|^(una )?(cita|reservacion)$/;
const PEDIDO = /\b((quiero|quisiera|necesito|hacer|hago|levantar|me gustaria|puedo) .*(pedido|pedir|ordenar|encargar|comprar))\b|^(un )?(pedido|pedir|ordenar|comprar)$/;
const CHANGE = /\b(cancelar|cancelo|cambiar|mover|reagendar|reprogramar|modificar)\b.*\b(cita|pedido|reservacion|reserva|turno|orden)\b/;
const QUESTION = /\b(cuanto|precio|cuesta|costo|donde|horario)\b/;

function intent(text, mode) {
  const t = plain(text);
  if (QUESTION.test(t) || CHANGE.test(t)) return null;
  if (mode !== 'pedido' && CITA.test(t)) return 'cita';
  if (mode !== 'cita' && PEDIDO.test(t)) return 'pedido';
  return null;
}
const wantsChange = text => CHANGE.test(plain(text));
const start = type => ({ type, step: 0, data: {}, at: Date.now() });
const question = f => f.step < STEPS[f.type].length ? STEPS[f.type][f.step][1] : 'Responde *SÍ* para confirmar o *NO* para corregir.';
const summary = (type, data) => STEPS[type].map(([k]) => `${type === 'cita' && k === 'what' ? 'Servicio' : LABELS[k]}: ${data[k]}`).join('\n');
const opening = f => `${f.type === 'cita' ? '📅 Claro, te ayudo con tu cita.' : '🛒 Claro, te tomo el pedido.'} ${question(f)}\n\n(Escribe *cancelar* para salir.)`;

// Avanza un paso. Devuelve { reply, cancelled?, done? }
function advance(f, text) {
  const t = plain(text);
  f.at = Date.now();
  if (/^(cancelar|cancela|cancelalo|salir|ya no|olvidalo)$/.test(t)) return { reply: 'Listo, lo cancelé. Si necesitas algo más, aquí ando.', cancelled: true };
  const steps = STEPS[f.type];
  if (f.step < steps.length) {
    const v = String(text).replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!/[\p{L}\p{N}]{2}|\d/u.test(v)) return { reply: question(f) };
    f.data[steps[f.step][0]] = v;
    f.step++;
    return { reply: f.step < steps.length ? question(f) : `Reviso:\n${summary(f.type, f.data)}\n\n${question(f)}` };
  }
  if (/^(si|sip|simon|claro|ok|okey|correcto|confirmo|confirmar|esta bien|va|dale|asi es)\b/.test(t)) return { done: true, reply: f.type === 'cita' ? '✅ Listo, ya pasé tu solicitud de cita. Te confirmamos por aquí.' : '✅ Listo, ya pasé tu pedido. Te confirmamos por aquí.' };
  if (/^(no|nop|corregir|cambiar)\b/.test(t)) { f.step = 0; f.data = {}; return { reply: `Va, lo corregimos. ${question(f)}` }; }
  return { reply: question(f) };
}
module.exports = { MODES, intent, wantsChange, start, opening, question, summary, advance };
