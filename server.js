const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { crearApp } = require('./app');
const { ipLocal } = require('./red');

if (fs.existsSync(path.join(__dirname, '.env'))) process.loadEnvFile(path.join(__dirname, '.env'));

const puerto = Number(process.env.PORT) || 3000;
const rutaDB = process.env.RUTA_DB || path.join(__dirname, 'datos', 'acreditacion.db');
fs.mkdirSync(path.dirname(rutaDB), { recursive: true });

const correoAdmin = process.env.CORREO_ADMIN || 'admin@acreditacion.local';
const claveAdmin = process.env.CLAVE_ADMIN || crypto.randomBytes(6).toString('hex');

const app = crearApp({ rutaDB, correoAdmin, claveAdmin, urlPublica: process.env.URL_PUBLICA, confiarProxy: process.env.DETRAS_DE_PROXY === '1' });
app.locals.lista.then(() => app.listen(puerto, err => {
    if (err) throw err;
    console.log(`acreditiglesiafrutillar lista en http://localhost:${puerto}`);
    if (ipLocal()) console.log(`  Desde un teléfono en el mismo wifi: http://${ipLocal()}:${puerto}`);
    console.log(`  Correo de administración: ${correoAdmin}`);
    if (!process.env.CLAVE_ADMIN) console.log(`  Contraseña temporal:      ${claveAdmin}`);
  }));
