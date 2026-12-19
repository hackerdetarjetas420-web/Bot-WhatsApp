// Cuestionario "Configura tu bot": el cliente contesta preguntas sencillas y de ahí salen
// las respuestas por palabra clave, la bienvenida y los datos que usa la IA.
const TONES = {
  amigable: ['Amigable y cercano', 'Habla de tú, cálido y cercano, con algún emoji.'],
  formal: ['Formal y profesional', 'Habla de usted, formal y profesional, sin emojis.'],
  divertido: ['Divertido y relajado', 'Habla de tú, con humor ligero y emojis.'],
  directo: ['Directo, respuestas cortas', 'Responde en una o dos líneas, directo al punto.']
};
const UNKNOWN = {
  confirmar: 'Decir que lo confirmamos y le avisamos',
  contacto: 'Mandarlo con una persona (usa el contacto de arriba)'
};
// [campo, pregunta, ejemplo, renglones]
const QUESTIONS = [
  ['negocio', '¿Cómo se llama tu negocio?', 'Pizzería La Esquina', 1],
  ['giro', '¿A qué se dedica?', 'Pizzas a la leña, para llevar y a domicilio en Cancún', 2],
  ['servicios', '¿Qué vendes y cuánto cuesta? (uno por línea: producto = precio)', 'Pizza grande = $220\nRefresco = $30', 5],
  ['horario', '¿Cuál es tu horario?', 'Martes a domingo de 1 a 11 pm', 1],
  ['ubicacion', '¿Dónde estás?', 'Av. Tulum 123, Cancún', 1],
  ['pago', '¿Cómo te pueden pagar?', 'Efectivo, tarjeta y transferencia', 1],
  ['cita', '¿Cómo hacen un pedido o una cita?', 'Dinos qué pizza quieres y tu dirección', 2],
  ['contacto', '¿Con quién los mandamos si quieren hablar con una persona?', 'Ana, 998 123 4567', 1],
  ['enlace', '¿Tienes página o redes?', 'instagram.com/laesquina', 1]
];
const SPECIAL = [
  ['excepciones', 'Casos especiales: “si preguntan esto = contesta esto” (uno por línea)', 'mascotas, perros = Sí aceptamos mascotas en la terraza\nfactura = Mándanos tu constancia fiscal y te la enviamos', 4],
  ['prohibido', '¿Qué NO debe decir o prometer tu bot?', 'No dar descuentos ni prometer tiempos de entrega', 2]
];

function clean(body) {
  const p = {};
  for (const [k, , , rows] of [...QUESTIONS, ...SPECIAL]) {
    const v = String(body[k] || '').replace(/\r\n/g, '\n').trim().slice(0, rows >= 4 ? 4000 : 400);
    p[k] = rows === 1 ? v.replace(/\s+/g, ' ') : v;
  }
  p.tono = Object.hasOwn(TONES, body.tono) ? body.tono : 'amigable';
  p.noSabe = Object.hasOwn(UNKNOWN, body.noSabe) ? body.noSabe : 'confirmar';
  return p;
}
const pairs = text => String(text || '').split('\n').map(l => {
  const i = l.indexOf('=');
  return i < 0 ? null : { left: l.slice(0, i).trim(), right: l.slice(i + 1).trim() };
}).filter(x => x && x.left && x.right);

// Respuestas por palabra clave que salen del cuestionario: [{ match, reply }]
function rulesFrom(p) {
  const out = [], add = (match, reply) => { if (reply) out.push({ match, reply }); };
  for (const x of pairs(p.excepciones)) add(x.left, x.right);
  for (const x of pairs(p.servicios)) {
    const name = x.left.replace(/[,|]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length >= 3) add(`precio ${name}, ${name}`, `${x.left}: ${x.right}`);
  }
  const list = p.servicios.split('\n').map(l => l.trim()).filter(Boolean).map(l => '• ' + l.replace(/\s*=\s*/, ': ')).join('\n');
  add('servicios, que ofrecen, que venden, que hacen, menu, catalogo, productos, precio, cuanto cuesta', list && `Esto es lo que manejamos:\n${list}`);
  add('horario, a que hora, cuando abren, cuando atienden, que dias abren, abren hoy, abren los, estan abiertos, cierran', p.horario && `🕒 ${p.horario}`);
  add('ubicacion, direccion, donde estan, como llegar', p.ubicacion && `📍 ${p.ubicacion}`);
  add('pago, formas de pago, metodos de pago, como pagar, como puedo pagar, como pago, puedo pagar, se puede pagar, tarjeta, transferencia, efectivo', p.pago && `💳 ${p.pago}`);
  add('cita, agendar, reservar, pedido, hacer un pedido, quiero pedir, ordenar', p.cita);
  add('hablar con una persona, hablar con alguien, asesor, humano, encargado, telefono, contacto', p.contacto && `👤 Te atiende: ${p.contacto}`);
  add('pagina web, sitio web, redes sociales, instagram, facebook', p.enlace && `🌐 ${p.enlace}`);
  return out;
}
const welcomeFrom = p => !p.negocio ? '' : p.tono === 'formal'
  ? `Buen día, gracias por comunicarse con ${p.negocio}. ¿En qué podemos ayudarle?`
  : `👋 ¡Hola! Gracias por escribir a ${p.negocio}. ¿En qué te ayudamos?`;
const fallbackFrom = p => {
  const formal = p.tono === 'formal';
  if (p.noSabe === 'contacto' && p.contacto) return formal ? `No cuento con ese dato. Le puede atender: ${p.contacto}` : `No tengo ese dato a la mano 🙏 Te puede atender: ${p.contacto}`;
  return formal ? 'Permítanos confirmarlo y le respondemos en breve.' : 'Déjame confirmarlo y en un momento te respondemos 🙏';
};
// Lo que la IA debe saber además de las respuestas por palabra clave.
function aiText(p) {
  if (!p) return '';
  return [
    p.negocio && `Atiendes a los clientes de: ${p.negocio}.`,
    p.giro && `Giro: ${p.giro}`,
    `Tono: ${(TONES[p.tono] || TONES.amigable)[1]}`,
    p.prohibido && `Nunca hagas ni digas esto: ${p.prohibido}`,
    `Si no tienes el dato, contesta: "${fallbackFrom(p)}"`
  ].filter(Boolean).join('\n');
}
module.exports = { TONES, UNKNOWN, QUESTIONS, SPECIAL, clean, rulesFrom, welcomeFrom, fallbackFrom, aiText };
