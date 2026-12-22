// Contraseñas: nunca se guardan, solo su huella scrypt con sal propia.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

async function cifrar(clave) {
  const sal = crypto.randomBytes(16);
  return sal.toString('hex') + ':' + (await scrypt(clave, sal, 64)).toString('hex');
}
// Sin usuario se calcula igual, para no revelar por el tiempo qué correos existen.
const FALSA = '00'.repeat(16) + ':' + '00'.repeat(64);
async function verificar(clave, guardada) {
  const [sal, huella] = (guardada || FALSA).split(':').map(h => Buffer.from(h, 'hex'));
  return crypto.timingSafeEqual(await scrypt(clave, sal, 64), huella) && !!guardada;
}

module.exports = { cifrar, verificar };
