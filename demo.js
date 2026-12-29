// Crea un evento de ejemplo con asistentes ficticios: npm run demo
const fs = require('node:fs');
const path = require('node:path');
const { abrirDB, nuevoCodigo } = require('./db');
const { rutValido } = require('./rut');
const { CAMPOS_INICIALES } = require('./campos');
if (fs.existsSync(path.join(__dirname, '.env'))) process.loadEnvFile(path.join(__dirname, '.env'));
const ruta = process.env.RUTA_DB || path.join(__dirname, 'datos', 'acreditacion.db');
fs.mkdirSync(path.dirname(ruta), { recursive: true });
const db = abrirDB(ruta);
const fecha = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) + 'T09:00';
const { lastInsertRowid: id } = db.prepare('INSERT INTO eventos (slug, nombre, lugar, fecha, aforo, campos) VALUES (?, ?, ?, ?, ?, ?)')
  .run('evento-demo-' + nuevoCodigo(4).toLowerCase(), 'Evento de demostración', 'Salón principal', fecha, 50,
    JSON.stringify({ ...CAMPOS_INICIALES, segundo_apellido: 'opcional', iglesia: 'opcional', comuna: 'opcional', region: 'opcional' }));
const gente = [
  ['Ana', 'Torres', 'Vidal', 'Iglesia Central', 'Temuco', 'Ponente'], ['Bruno', 'Díaz', 'Mora', 'Iglesia Norte', 'Antofagasta', 'Prensa'],
  ['Carla', 'Muñoz', 'Reyes', 'Iglesia Central', 'Temuco', 'General'], ['Diego', 'Paredes', 'Lagos', 'Iglesia del Lago', 'Villarrica', 'VIP'],
  ['Elena', 'Rojas', 'Silva', 'Iglesia Central', 'Temuco', 'Staff'], ['Fabián', 'Soto', 'Pinto', 'Iglesia Sur', 'Osorno', 'General'],
  ['Gabriela', 'Núñez', 'Castro', 'Iglesia del Lago', 'Villarrica', 'General'], ['Hugo', 'Lara', 'Peña', 'Iglesia Norte', 'Antofagasta', 'General'],
];
const REGION = { Temuco: 'La Araucanía', Villarrica: 'La Araucanía', Antofagasta: 'Antofagasta', Osorno: 'Los Lagos' };
// RUT ficticios con dígito verificador correcto.
const rutDemo = n => [...'0123456789K'].map(d => n + d).find(rutValido);
gente.forEach(([n, a1, a2, iglesia, comuna, tipo], i) => db.prepare(`INSERT INTO asistentes
  (evento_id, codigo, nombre, nombres, primer_apellido, segundo_apellido, documento, email, iglesia, comuna, region, tipo, creado, ingreso)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, nuevoCodigo(), `${n} ${a1} ${a2}`, n, a1, a2, rutDemo(String(1000001 + i)),
  `persona${i + 1}@example.com`, iglesia, comuna, REGION[comuna], tipo, new Date().toISOString(), i < 3 ? new Date(Date.now() - i * 6e5).toISOString() : null));
console.log('Evento de demostración creado. Inicia la plataforma con: npm start');
