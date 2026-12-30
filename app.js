const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const QRCode = require('qrcode');
const { abrirDB, nuevoCodigo, TIPOS } = require('./db');
const { leerCSV } = require('./csv');
const { escribirExcel, leerExcel } = require('./excel');
const { CAMPOS, TEMPLO_MATRIZ, ESTADOS, CAMPOS_INICIALES, camposDe } = require('./campos');
const { normRut, rutValido, verRut } = require('./rut');
const { cifrar, verificar } = require('./claves');
const { ipLocal } = require('./red');
const { leerCedula } = require('./cedula');
const { ORIGINAL, disenos } = require('./diseno');

const HORAS_SESION = 14;
const COOKIE = 'sesion';

class ErrorUsuario extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}

const texto = (v, max = 120) => (typeof v === 'string' ? v : '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
const normCorreo = v => texto(v).toLowerCase();
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Celular chileno: se guarda como "+56 9 1234 5678". Otro formato (de una lista importada) queda tal cual.
function normTelefono(v) {
  const t = texto(v, 30), m = t.replace(/[\s().-]/g, '').match(/^(?:(?:\+?56)?9)?(\d{4})(\d{4})$/);
  return m ? `+56 9 ${m[1]} ${m[2]}` : t;
}
// 'Sí', 'No' o vacío; null si dice otra cosa.
function normSiNo(v) {
  const t = texto(v, 10).toLowerCase();
  return !t ? '' : ['sí', 'si', 's'].includes(t) ? 'Sí' : ['no', 'n'].includes(t) ? 'No' : null;
}
const normCodigo = v => texto(v, 40).toUpperCase().replace(/[^0-9A-Z]/g, '');

function crearApp({ rutaDB, correoAdmin, claveAdmin, urlPublica = '', confiarProxy = false }) {
  if (!CORREO.test(normCorreo(correoAdmin)) || !claveAdmin) {
    throw new Error('Faltan CORREO_ADMIN (un correo válido) o CLAVE_ADMIN.');
  }
  const db = abrirDB(rutaDB);
  const app = express();
  const diseno = disenos(db);
  app.disable('x-powered-by');
  if (confiarProxy) app.set('trust proxy', 1);
  app.use(express.json({ limit: '3mb' }));
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });

  // ---------- Cuentas y sesiones ----------
  const sesiones = new Map(); // token -> { usuario, vence }
  const intentos = new Map(); // "ip|correo" -> { n, vence }
  const u = {
    porId: db.prepare('SELECT id, correo, nombre, rol, principal FROM usuarios WHERE id = ?'),
    porCorreo: db.prepare('SELECT * FROM usuarios WHERE correo = ?'),
    todos: db.prepare('SELECT id, correo, nombre, rol, principal FROM usuarios ORDER BY nombre COLLATE NOCASE'),
    clave: db.prepare('UPDATE usuarios SET clave = ? WHERE id = ?'),
  };

  // La cuenta principal siempre coincide con la configuración: así se recupera una clave olvidada.
  async function prepararAdmin() {
    const correo = normCorreo(correoAdmin), clave = await cifrar(claveAdmin);
    db.exec('BEGIN');
    db.prepare('DELETE FROM usuarios WHERE principal = 1 AND correo <> ?').run(correo);
    db.prepare(`INSERT INTO usuarios (correo, nombre, clave, rol, principal) VALUES (?, 'Administración', ?, 'admin', 1)
      ON CONFLICT (correo) DO UPDATE SET clave = excluded.clave, rol = 'admin', principal = 1`).run(correo, clave);
    db.exec('COMMIT');
  }
  app.locals.lista = prepararAdmin();

  function tokenDe(req) {
    const m = (req.headers.cookie || '').match(/(?:^|;\s*)sesion=([a-f0-9]{64})/);
    return m && m[1];
  }
  // Se consulta la cuenta en cada petición: si se elimina, su sesión deja de valer al momento.
  function sesionDe(req) {
    const t = tokenDe(req), s = t && sesiones.get(t);
    if (!s) return null;
    const usuario = s.vence > Date.now() && u.porId.get(s.usuario);
    if (!usuario) { sesiones.delete(t); return null; }
    return usuario;
  }
  const exigir = (...roles) => (req, res, next) => {
    const s = sesionDe(req);
    if (!s) throw new ErrorUsuario(401, 'Inicia sesión para continuar.');
    if (!roles.includes(s.rol)) throw new ErrorUsuario(403, 'Solo administración puede hacer esto.');
    next();
  };
  const equipo = exigir('admin', 'equipo');
  const admin = exigir('admin');

  app.post('/api/login', async (req, res) => {
    const ahora = Date.now();
    for (const [k, v] of intentos) if (v.vence < ahora) intentos.delete(k);
    for (const [k, v] of sesiones) if (v.vence < ahora) sesiones.delete(k);
    const correo = normCorreo(req.body?.correo), clave = String(req.body?.clave ?? '').slice(0, 200);
    // Por cuenta, para que un error no bloquee a todo el equipo en el mismo wifi; y un tope mayor por red.
    const topes = [[`${req.ip}|${correo}`, 10], [req.ip, 60]];
    if (topes.some(([k, max]) => intentos.get(k)?.n >= max)) throw new ErrorUsuario(429, 'Demasiados intentos. Espera 15 minutos.');
    // Se cuenta antes de verificar: así no se escapan intentos simultáneos.
    for (const [k] of topes) { const it = intentos.get(k) || { n: 0, vence: ahora + 15 * 60e3 }; it.n++; intentos.set(k, it); }
    const usuario = u.porCorreo.get(correo);
    if (!await verificar(clave, usuario?.clave)) throw new ErrorUsuario(401, 'Correo o contraseña incorrectos.');
    intentos.delete(topes[0][0]);
    intentos.get(req.ip).n--;
    const token = crypto.randomBytes(32).toString('hex');
    sesiones.set(token, { usuario: usuario.id, vence: ahora + HORAS_SESION * 3600e3 });
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: HORAS_SESION * 3600e3 });
    res.json({ rol: usuario.rol });
  });
  app.post('/api/logout', (req, res) => {
    sesiones.delete(tokenDe(req));
    res.clearCookie(COOKIE).json({ ok: true });
  });
  app.get('/api/yo', (req, res) => { const s = sesionDe(req); res.json({ rol: s?.rol ?? null, nombre: s?.nombre ?? null }); });

  function validarClave(v) {
    if (typeof v !== 'string' || v.length < 8 || v.length > 200) throw new ErrorUsuario(400, 'La contraseña debe tener al menos 8 caracteres.');
    return v;
  }
  function cuentaEditable(id) {
    const c = u.porId.get(Number(id) || 0);
    if (!c) throw new ErrorUsuario(404, 'Esa cuenta ya no existe.');
    if (c.principal) throw new ErrorUsuario(400, 'La cuenta principal se cambia en el archivo .env.');
    return c;
  }
  app.get('/api/usuarios', admin, (req, res) => res.json(u.todos.all()));
  app.post('/api/usuarios', admin, async (req, res) => {
    const nombre = texto(req.body?.nombre), correo = normCorreo(req.body?.correo);
    if (nombre.length < 2) throw new ErrorUsuario(400, 'Escribe el nombre.');
    if (!CORREO.test(correo)) throw new ErrorUsuario(400, 'El correo no parece válido.');
    const clave = await cifrar(validarClave(req.body?.clave));
    const r = db.prepare('INSERT INTO usuarios (correo, nombre, clave, rol) VALUES (?, ?, ?, ?) ON CONFLICT (correo) DO NOTHING')
      .run(correo, nombre, clave, req.body?.rol === 'admin' ? 'admin' : 'equipo');
    if (!r.changes) throw new ErrorUsuario(409, 'Ya existe una cuenta con ese correo.');
    res.status(201).json({ ok: true });
  });
  app.put('/api/usuarios/:id/nombre', admin, (req, res) => {
    const nombre = texto(req.body?.nombre);
    if (nombre.length < 2) throw new ErrorUsuario(400, 'Escribe el nombre.');
    const r = db.prepare('UPDATE usuarios SET nombre = ? WHERE id = ?').run(nombre, Number(req.params.id) || 0);
    if (!r.changes) throw new ErrorUsuario(404, 'Esa cuenta ya no existe.');
    res.json({ ok: true });
  });
  app.put('/api/usuarios/:id/clave', admin, async (req, res) => {
    const c = cuentaEditable(req.params.id);
    u.clave.run(await cifrar(validarClave(req.body?.clave)), c.id);
    for (const [k, s] of sesiones) if (s.usuario === c.id) sesiones.delete(k);
    res.json({ ok: true });
  });
  app.delete('/api/usuarios/:id', admin, (req, res) => {
    db.prepare('DELETE FROM usuarios WHERE id = ?').run(cuentaEditable(req.params.id).id);
    res.json({ ok: true });
  });

  // ---------- Consultas ----------
  const q = {
    evento: db.prepare('SELECT * FROM eventos WHERE id = ?'),
    eventoSlug: db.prepare('SELECT * FROM eventos WHERE slug = ?'),
    eventos: db.prepare(`SELECT e.*, COUNT(a.id) AS inscritos, COUNT(a.ingreso) AS ingresos
      FROM eventos e LEFT JOIN asistentes a ON a.evento_id = e.id GROUP BY e.id ORDER BY e.fecha DESC, e.id DESC`),
    contar: db.prepare('SELECT COUNT(*) AS n FROM asistentes WHERE evento_id = ?'),
    porCodigo: db.prepare('SELECT * FROM asistentes WHERE codigo = ?'),
    asistentes: db.prepare(`SELECT *, EXISTS (SELECT 1 FROM cedulas c WHERE c.asistente_id = asistentes.id) AS cedula
      FROM asistentes WHERE evento_id = ? ORDER BY nombre COLLATE NOCASE`),
    persona: db.prepare(`SELECT nombres, primer_apellido, segundo_apellido, iglesia, comuna, region, cargo, templo_anexo, grupo, email, telefono
      FROM asistentes WHERE documento = ? ORDER BY creado DESC, id DESC LIMIT 20`),
    guardarCedula: db.prepare('INSERT INTO cedulas (asistente_id, frente, dorso) SELECT id, ?, ? FROM asistentes WHERE codigo = ?'),
    cedula: db.prepare('SELECT c.* FROM cedulas c JOIN asistentes a ON a.id = c.asistente_id WHERE a.id = ? AND a.evento_id = ?'),
    insertar: db.prepare(`INSERT INTO asistentes (evento_id, codigo, nombre, nombres, primer_apellido, segundo_apellido,
        documento, email, telefono, iglesia, comuna, region, cargo, templo_anexo, grupo, movilizacion, observacion, tipo, origen, creado, ingreso)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (evento_id, documento) DO NOTHING`),
    // La condición "ingreso IS NULL" hace que dos puertas no puedan admitir el mismo código.
    ingresar: db.prepare('UPDATE asistentes SET ingreso = ? WHERE codigo = ? AND evento_id = ? AND ingreso IS NULL'),
  };

  function buscarEvento(id) {
    const e = /^\d{1,12}$/.test(id) && q.evento.get(Number(id));
    if (!e) throw new ErrorUsuario(404, 'Ese evento no existe.');
    return e;
  }

  // "localhost" no sirve en un teléfono: se cambia por la dirección de este equipo en el wifi.
  function enlaceDe(req, e) {
    const u = new URL(urlPublica || `${req.protocol}://${req.get('host')}`);
    if (['localhost', '127.0.0.1'].includes(u.hostname)) u.hostname = ipLocal() || u.hostname;
    const soloRed = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname);
    return { enlace: `${u.origin}/e/${e.slug}`, soloRed };
  }

  function validarAsistente(d) {
    const a = {
      nombres: texto(d?.nombres), primer_apellido: texto(d?.primer_apellido), segundo_apellido: texto(d?.segundo_apellido),
      documento: normRut(texto(d?.documento, 40)), email: normCorreo(d?.email), telefono: normTelefono(d?.telefono),
      iglesia: texto(d?.iglesia), comuna: texto(d?.comuna, 60), region: texto(d?.region, 60),
      cargo: texto(d?.cargo, 60), templo_anexo: texto(d?.templo_anexo),
      grupo: texto(d?.grupo), movilizacion: normSiNo(d?.movilizacion), observacion: texto(d?.observacion, 300),
      tipo: TIPOS.find(t => t.toLowerCase() === texto(d?.tipo).toLowerCase()) || 'General',
    };
    a.nombre = [a.nombres, a.primer_apellido, a.segundo_apellido].filter(Boolean).join(' ');
    if (a.nombres.length < 2) throw new ErrorUsuario(400, 'Escribe los nombres.');
    if (!rutValido(a.documento)) throw new ErrorUsuario(400, 'El RUT no es válido. Revisa el número y el dígito verificador.');
    if (a.email && !CORREO.test(a.email)) throw new ErrorUsuario(400, 'El correo no parece válido.');
    if (a.movilizacion === null) throw new ErrorUsuario(400, 'En «Movilización propia» solo puede decir Sí o No.');
    return a;
  }

  // En los formularios el apellido va aparte; una lista importada puede traer el nombre completo junto.
  // Lo que el evento oculta no se guarda, aunque llegue en la petición.
  function validarFormulario(d, evento, formulario) {
    const campos = camposDe(evento, formulario);
    if (d?.templo === TEMPLO_MATRIZ) d = { ...d, templo_anexo: TEMPLO_MATRIZ };
    else if (d?.templo === 'Templo Anexo' && campos.templo_anexo !== 'oculto' && !texto(d.templo_anexo)) throw new ErrorUsuario(400, 'Selecciona cuál templo anexo.');
    const a = validarAsistente({ ...d, ...Object.fromEntries(Object.keys(CAMPOS).filter(k => campos[k] === 'oculto').map(k => [k, ''])) });
    if (a.movilizacion !== 'No') a.observacion = '';
    if (!a.primer_apellido) throw new ErrorUsuario(400, 'Escribe el primer apellido.');
    for (const k in CAMPOS) if (campos[k] === 'obligatorio' && !a[k]) throw new ErrorUsuario(400, `Falta completar «${CAMPOS[k]}».`);
    if (a.telefono && !/^\+56 9 \d{4} \d{4}$/.test(a.telefono)) throw new ErrorUsuario(400, 'Al teléfono le faltan o le sobran números: son 8 después de +56 9.');
    return a;
  }

  // Devuelve el código, o null si el RUT ya estaba inscrito.
  // node:sqlite es síncrono: entre contar e insertar no se cuela otra petición.
  function inscribir(evento, a, { origen = 'preinscrito', presente = false } = {}) {
    if (evento.aforo != null && q.contar.get(evento.id).n >= evento.aforo) {
      throw new ErrorUsuario(409, 'El evento completó su aforo.');
    }
    const codigo = nuevoCodigo();
    const ahora = new Date().toISOString();
    const r = q.insertar.run(evento.id, codigo, a.nombre, a.nombres, a.primer_apellido, a.segundo_apellido,
      a.documento, a.email, a.telefono, a.iglesia, a.comuna, a.region, a.cargo, a.templo_anexo,
      a.grupo, a.movilizacion, a.observacion, a.tipo, origen, ahora, presente ? ahora : null);
    return r.changes ? codigo : null;
  }

  // Las fotos llegan como "data:image/jpeg;base64,...", ya reducidas por el navegador.
  function fotosCedula(d) {
    const foto = v => {
      const m = typeof v === 'string' && v.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/), b = m && Buffer.from(m[1], 'base64');
      if (!b || b.length < 1000 || b.length > 1e6 || b.readUIntBE(0, 3) !== 0xffd8ff) throw new ErrorUsuario(400, 'No se pudo usar la foto de la cédula. Tómala de nuevo por ambos lados.');
      return b;
    };
    return { frente: foto(d?.frente), dorso: foto(d?.dorso) };
  }

  // ---------- Público ----------
  app.get('/api/publico/eventos/:slug', (req, res) => {
    const e = q.eventoSlug.get(req.params.slug);
    if (!e) throw new ErrorUsuario(404, 'Ese evento no existe.');
    const lleno = e.aforo != null && q.contar.get(e.id).n >= e.aforo;
    res.json({ nombre: e.nombre, lugar: e.lugar, fecha: e.fecha, abierto: !!e.abierto, lleno, campos: camposDe(e, 'publico') });
  });

  app.post('/api/publico/eventos/:slug/inscripcion', (req, res) => {
    const e = q.eventoSlug.get(req.params.slug);
    if (!e) throw new ErrorUsuario(404, 'Ese evento no existe.');
    if (!e.abierto) throw new ErrorUsuario(403, 'La inscripción está cerrada.');
    const a = validarFormulario(req.body, e, 'publico');
    a.tipo = 'General'; // nadie se inscribe a sí mismo como VIP o Staff
    const codigo = inscribir(e, a);
    // No se entrega el código existente: bastaría conocer un RUT ajeno para robar la entrada.
    if (!codigo) throw new ErrorUsuario(409, 'Ese RUT ya está inscrito. Si perdiste tu credencial, pídela a la organización.');
    res.status(201).json({ codigo });
  });

  app.get('/api/publico/credencial/:codigo', (req, res) => {
    const a = q.porCodigo.get(normCodigo(req.params.codigo));
    if (!a) throw new ErrorUsuario(404, 'No encontramos esa credencial.');
    const e = q.evento.get(a.evento_id);
    res.json({
      codigo: a.codigo, nombre: a.nombre, iglesia: a.iglesia, tipo: a.tipo,
      evento: { nombre: e.nombre, lugar: e.lugar, fecha: e.fecha, diseno: diseno.de(e) },
    });
  });

  app.get('/api/publico/qr/:codigo', async (req, res) => {
    const codigo = normCodigo(req.params.codigo);
    if (!codigo) throw new ErrorUsuario(404, 'Código vacío.');
    const svg = await QRCode.toString(codigo, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(svg);
  });

  // El nombre del logo depende de su contenido: si cambia el logo, cambia la dirección.
  app.get('/api/publico/logo/:id', (req, res) => {
    const png = diseno.logo(req.params.id);
    if (!png) throw new ErrorUsuario(404, 'Ese logo ya no existe.');
    res.type('png').set('Cache-Control', 'public, max-age=31536000, immutable').send(Buffer.from(png));
  });

  // ---------- Equipo (administración y acreditadores) ----------
  app.get('/api/eventos', equipo, (req, res) => res.json(q.eventos.all()));
  app.get('/api/eventos/:id/asistentes', equipo, (req, res) => {
    const e = buscarEvento(req.params.id);
    res.json({ evento: { ...e, diseno: diseno.de(e), campos: camposDe(e, 'manual'), campos_agregar: camposDe(e, 'agregar'), campos_propios: !!e.campos }, ...enlaceDe(req, e), tipos: TIPOS, asistentes: q.asistentes.all(e.id) });
  });
  app.get('/api/eventos/:id/qr-inscripcion.svg', equipo, async (req, res) => {
    const { enlace } = enlaceDe(req, buscarEvento(req.params.id));
    res.type('image/svg+xml').send(await QRCode.toString(enlace, { type: 'svg', margin: 2 }));
  });
  app.get('/api/eventos/:id/qr-inscripcion.png', equipo, async (req, res) => {
    const e = buscarEvento(req.params.id);
    res.attachment(`qr-${e.slug}.png`).type('png').send(await QRCode.toBuffer(enlaceDe(req, e).enlace, { width: 1200, margin: 3 }));
  });

  app.post('/api/eventos/:id/ingreso', equipo, (req, res) => {
    const e = buscarEvento(req.params.id);
    const codigo = normCodigo(req.body?.codigo);
    const admitido = q.ingresar.run(new Date().toISOString(), codigo, e.id).changes === 1;
    const a = q.porCodigo.get(codigo);
    if (!a) return res.json({ resultado: 'desconocido' });
    if (a.evento_id !== e.id) return res.json({ resultado: 'otro_evento' });
    const { nombre, iglesia, tipo, documento, ingreso } = a;
    res.json({ resultado: admitido ? 'admitido' : 'repetido', asistente: { nombre, iglesia, tipo, documento, ingreso } });
  });

  // Datos de una persona según eventos o listas anteriores. Solo para el equipo: en la inscripción
  // pública bastaría escribir un RUT ajeno para ver su correo y teléfono.
  app.post('/api/personas/buscar', equipo, (req, res) => {
    const rut = normRut(texto(req.body?.documento, 40)), filas = rutValido(rut) ? q.persona.all(rut) : [];
    if (!filas.length) return res.json({ persona: null });
    // Vale lo más reciente; lo que ahí esté vacío se toma de registros más antiguos.
    const persona = Object.fromEntries(Object.keys(filas[0]).map(k => [k, filas.find(f => f[k])?.[k] || '']));
    // El nombre completo sale siempre de un mismo registro, para no mezclar dos formas de escribirlo.
    const { nombres, primer_apellido, segundo_apellido } = filas.find(f => f.primer_apellido) || filas[0];
    res.json({ persona: { ...persona, nombres, primer_apellido, segundo_apellido } });
  });

  // Solo lee: las fotos no se guardan hasta registrar al asistente.
  app.post('/api/cedula/leer', equipo, async (req, res) => {
    const { frente, dorso } = fotosCedula(req.body);
    res.json(await leerCedula(frente, dorso));
  });

  app.post('/api/eventos/:id/registro-manual', equipo, (req, res) => {
    const e = buscarEvento(req.params.id);
    const a = validarFormulario(req.body, e, 'manual');
    a.tipo = 'General';
    const fotos = req.body.cedula ? fotosCedula(req.body.cedula) : null;
    let codigo;
    db.exec('BEGIN');
    try {
      codigo = inscribir(e, a, { origen: 'manual', presente: req.body.presente === true });
      if (!codigo) throw new ErrorUsuario(409, 'Ese RUT ya está inscrito. Búscalo en Pre-inscritos.');
      if (fotos) q.guardarCedula.run(fotos.frente, fotos.dorso, codigo);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    res.status(201).json({ codigo, nombre: a.nombre });
  });

  // ---------- Administración ----------
  function validarEvento(d) {
    const e = { nombre: texto(d?.nombre), lugar: texto(d?.lugar), fecha: texto(d?.fecha, 16), aforo: null };
    if (!e.nombre) throw new ErrorUsuario(400, 'Escribe el nombre del evento.');
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(e.fecha)) throw new ErrorUsuario(400, 'Indica fecha y hora.');
    if (d.aforo !== '' && d.aforo != null) {
      e.aforo = Number(d.aforo);
      if (!Number.isInteger(e.aforo) || e.aforo < 1) throw new ErrorUsuario(400, 'El aforo debe ser un número entero mayor que cero.');
    }
    return e;
  }

  function validarCampos(d, actuales) {
    const campos = Object.fromEntries(Object.keys(CAMPOS).map(k => [k, d?.[k] ?? actuales[k]]));
    if (Object.values(campos).some(v => !ESTADOS.includes(v))) throw new ErrorUsuario(400, 'Revisa los campos del formulario.');
    return JSON.stringify(campos);
  }

  app.post('/api/eventos', admin, (req, res) => {
    const e = validarEvento(req.body), campos = validarCampos(req.body.campos, CAMPOS_INICIALES);
    const base = e.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const slug = `${base || 'evento'}-${nuevoCodigo(4).toLowerCase()}`;
    const r = db.prepare('INSERT INTO eventos (slug, nombre, lugar, fecha, aforo, campos) VALUES (?, ?, ?, ?, ?, ?)').run(slug, e.nombre, e.lugar, e.fecha, e.aforo, campos);
    res.status(201).json(q.evento.get(r.lastInsertRowid));
  });

  app.put('/api/eventos/:id', admin, (req, res) => {
    const actual = buscarEvento(req.params.id);
    const e = validarEvento({ ...actual, ...req.body });
    const abierto = 'abierto' in (req.body || {}) ? (req.body.abierto ? 1 : 0) : actual.abierto;
    // Un evento anterior a esta opción conserva siempre sus campos.
    const campos = actual.campos && validarCampos(req.body?.campos, camposDe(actual));
    db.prepare('UPDATE eventos SET nombre = ?, lugar = ?, fecha = ?, aforo = ?, abierto = ?, campos = ? WHERE id = ?')
      .run(e.nombre, e.lugar, e.fecha, e.aforo, abierto, campos, actual.id);
    res.json(q.evento.get(actual.id));
  });

  app.get('/api/eventos/:id/diseno', admin, (req, res) => {
    const e = buscarEvento(req.params.id);
    res.json({ evento: { id: e.id, nombre: e.nombre }, diseno: diseno.de(e), base: ORIGINAL, tipos: TIPOS });
  });
  app.put('/api/eventos/:id/diseno', admin, (req, res) => {
    const e = buscarEvento(req.params.id);
    let png = null;
    if (req.body?.logo) {
      const m = String(req.body.logo).match(/^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/);
      png = m && Buffer.from(m[1], 'base64');
      if (!png || png.length > 1e6 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new ErrorUsuario(400, 'No se pudo usar ese logo. Prueba con otra imagen.');
    }
    res.json({ diseno: diseno.guardar(e, req.body?.diseno, png, req.body?.todos === true) });
  });

  app.post('/api/eventos/:id/asistentes', admin, (req, res) => {
    const e = buscarEvento(req.params.id), codigo = inscribir(e, validarFormulario(req.body, e, 'agregar'));
    if (!codigo) throw new ErrorUsuario(409, 'Ese RUT ya está inscrito en este evento.');
    res.status(201).json({ codigo });
  });

  app.delete('/api/eventos/:id/asistentes/:aid', admin, (req, res) => {
    const r = db.prepare('DELETE FROM asistentes WHERE id = ? AND evento_id = ?').run(Number(req.params.aid) || 0, buscarEvento(req.params.id).id);
    if (!r.changes) throw new ErrorUsuario(404, 'Esa persona ya no está en la lista.');
    res.json({ ok: true });
  });

  app.get('/api/eventos/:id/asistentes/:aid/cedula/:lado', admin, (req, res) => {
    const c = q.cedula.get(Number(req.params.aid) || 0, buscarEvento(req.params.id).id);
    if (!c || !['frente', 'dorso'].includes(req.params.lado)) throw new ErrorUsuario(404, 'No hay foto de la cédula.');
    res.type('jpeg').send(Buffer.from(c[req.params.lado]));
  });
  app.delete('/api/eventos/:id/asistentes/:aid/cedula', admin, (req, res) => {
    const c = q.cedula.get(Number(req.params.aid) || 0, buscarEvento(req.params.id).id);
    if (c) db.prepare('DELETE FROM cedulas WHERE asistente_id = ?').run(c.asistente_id);
    res.json({ ok: true });
  });

  app.post('/api/eventos/:id/asistentes/:aid/anular-ingreso', admin, (req, res) => {
    const r = db.prepare('UPDATE asistentes SET ingreso = NULL WHERE id = ? AND evento_id = ?').run(Number(req.params.aid) || 0, buscarEvento(req.params.id).id);
    if (!r.changes) throw new ErrorUsuario(404, 'Esa persona ya no está en la lista.');
    res.json({ ok: true });
  });

  // La lista llega como texto (csv) o como archivo de Excel en base64 (xlsx).
  async function filasDe(d) {
    if (typeof d?.xlsx !== 'string') return leerCSV(typeof d?.csv === 'string' ? d.csv : '');
    try { return await leerExcel(Buffer.from(d.xlsx, 'base64')); }
    catch { throw new ErrorUsuario(400, 'No se pudo abrir ese archivo de Excel. Guárdalo de nuevo como .xlsx e inténtalo otra vez.'); }
  }
  app.post('/api/eventos/:id/importar', admin, async (req, res) => {
    const filas = await filasDe(req.body);
    const e = buscarEvento(req.params.id);
    const sinTilde = s => s.trim().toLowerCase().replace(/_/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const cab = (filas.shift() || []).map(sinTilde);
    const alias = {
      nombres: ['nombres', 'nombre', 'nombre completo'], documento: ['rut', 'run', 'documento', 'cedula'],
      primer_apellido: ['primer apellido', 'apellido paterno', 'apellido', 'apellidos'], segundo_apellido: ['segundo apellido', 'apellido materno'],
      telefono: ['telefono', 'celular', 'fono'], comuna: ['comuna'], region: ['region'],
      cargo: ['cargo'], templo_anexo: ['templo anexo', 'templo'],
      grupo: ['grupo/departamento', 'grupo / departamento', 'grupo', 'departamento'], movilizacion: ['movilizacion propia', 'movilizacion'], observacion: ['observacion', 'observaciones'],
      email: ['email', 'correo', 'e-mail', 'correo electronico'], iglesia: ['iglesia', 'congregacion', 'empresa', 'organizacion'], tipo: ['tipo', 'categoria'],
    };
    const col = Object.fromEntries(Object.entries(alias).map(([k, v]) => [k, cab.findIndex(c => v.includes(c))]));
    if (col.nombres < 0 || col.documento < 0) {
      throw new ErrorUsuario(400, 'La primera fila debe tener al menos las columnas "nombres" y "rut".');
    }
    let agregados = 0, repetidos = 0;
    const errores = [];
    db.exec('BEGIN');
    try {
      filas.forEach((f, i) => {
        try {
          const a = validarAsistente(Object.fromEntries(Object.entries(col).map(([k, c]) => [k, c < 0 ? '' : f[c] ?? ''])));
          inscribir(e, a) ? agregados++ : repetidos++;
        } catch (err) {
          if (!(err instanceof ErrorUsuario)) throw err;
          errores.push(`Registro ${i + 1} (${texto(f[col.nombres], 40) || 'sin nombre'}): ${err.message}`);
        }
      });
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    res.json({ agregados, repetidos, errores });
  });

  // Hora de Chile, como la muestra la plataforma. Excel no guarda zona horaria: se le entrega la hora ya convertida.
  const horaChile = iso => new Date(new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T') + 'Z');
  // Los títulos coinciden con los que reconoce Importar lista: lo exportado se puede volver a cargar.
  const COLUMNAS = [
    ['RUT', a => verRut(a.documento)], ['Nombres', a => a.nombres], ['Primer apellido', a => a.primer_apellido], ['Segundo apellido', a => a.segundo_apellido],
    ['Iglesia', a => a.iglesia], ['Comuna', a => a.comuna], ['Región', a => a.region], ['Cargo', a => a.cargo], ['Templo', a => a.templo_anexo],
    ['Grupo/Departamento', a => a.grupo], ['Movilización propia', a => a.movilizacion], ['Observación', a => a.observacion],
    ['Correo', a => a.email], ['Teléfono', a => a.telefono], ['Tipo', a => a.tipo], ['Origen', a => a.origen], ['Código', a => a.codigo],
    ['Ingresó', a => a.ingreso ? 'Sí' : 'No'], ['Hora de ingreso', a => a.ingreso ? horaChile(a.ingreso) : null, true],
  ];
  app.get('/api/eventos/:id/exportar.xlsx', admin, async (req, res) => {
    const e = buscarEvento(req.params.id);
    const filas = q.asistentes.all(e.id).map(a => COLUMNAS.map(([, dato]) => dato(a)));
    const libro = await escribirExcel('Asistentes', COLUMNAS.map(([titulo, , fecha]) => ({ titulo, fecha })), filas);
    res.attachment(`asistentes-${e.slug}.xlsx`).send(libro);
  });

  // ---------- Páginas ----------
  const pub = path.join(__dirname, 'public');
  const pagina = f => (req, res) => res.sendFile(path.join(pub, f));
  app.get('/', (req, res) => res.redirect('/admin'));
  app.get('/entrar', pagina('entrar.html'));
  app.get('/admin', pagina('admin.html'));
  app.get('/acreditar', pagina('acreditar.html'));
  app.get('/puerta', (req, res) => res.redirect('/acreditar'));
  app.get('/cartel', pagina('cartel.html'));
  app.get('/imprimir', pagina('imprimir.html'));
  app.get('/diseno', pagina('diseno.html'));
  app.get('/e/:slug', pagina('inscripcion.html'));
  app.get('/c/:codigo', pagina('credencial.html'));
  app.get('/lib/jsQR.js', (req, res) => res.sendFile(require.resolve('jsqr/dist/jsQR.js')));
  app.get('/lib/rut.js', (req, res) => res.sendFile(path.join(__dirname, 'rut.js')));
  app.get('/lib/campos.js', (req, res) => res.sendFile(path.join(__dirname, 'campos.js')));
  app.use(express.static(pub, { index: false }));

  app.use((req, res) => res.status(404).json({ error: 'No encontrado.' }));
  app.use((err, req, res, next) => {
    if (err instanceof ErrorUsuario) return res.status(err.estado).json({ error: err.message });
    if (err.status === 413) return res.status(413).json({ error: 'El archivo es demasiado grande (máximo 3 MB).' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Solicitud no válida.' });
    console.error(err);
    res.status(500).json({ error: 'Algo falló en el servidor. Inténtalo de nuevo.' });
  });

  app.locals.db = db;
  return app;
}

module.exports = { crearApp };
