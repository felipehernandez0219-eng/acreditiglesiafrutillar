const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { DatabaseSync } = require('node:sqlite');
const { abrirDB } = require('../db');
const { rutValido } = require('../rut');
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { leerExcel } = require('../excel');
const { interpretar, cerrarLector } = require('../cedula');

let srv, base, bd, admin, puerta, ev, otro;
const pedir = async (metodo, ruta, cuerpo, cookie) => {
  const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) }, body: cuerpo && JSON.stringify(cuerpo) });
  const t = await r.text();
  let datos; try { datos = JSON.parse(t); } catch { datos = t; }
  return { estado: r.status, datos, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const eventoNuevo = (nombre, extra) => pedir('POST', '/api/eventos', { nombre, fecha: '2030-05-10T09:00', ...extra }, admin).then(r => r.datos);
// Evento creado antes de que existieran los «Campos del formulario».
const evento = async (nombre, extra) => {
  const e = await eventoNuevo(nombre, extra);
  bd.prepare('UPDATE eventos SET campos = NULL WHERE id = ?').run(e.id);
  return e;
};
const exportar = async e => {
  const r = await fetch(`${base}/api/eventos/${e.id}/exportar.xlsx`, { headers: { cookie: admin } });
  assert.equal(r.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return Buffer.from(await r.arrayBuffer());
};
const importarExcel = (e, datos) => pedir('POST', `/api/eventos/${e.id}/importar`, { xlsx: datos.toString('base64') }, admin);
const lista = async e => (await pedir('GET', `/api/eventos/${e.id}/asistentes`, null, admin)).datos;

// RUT de prueba con dígito verificador correcto.
const rut = n => [...'0123456789K'].map(d => String(n) + d).find(rutValido);
const entrar = (correo, clave) => pedir('POST', '/api/login', { correo, clave });

before(async () => {
  const app = crearApp({ rutaDB: ':memory:', correoAdmin: 'Admin@b.co', claveAdmin: 'a' });
  await app.locals.lista;
  bd = app.locals.db;
  srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  base = 'http://127.0.0.1:' + srv.address().port;
  admin = (await entrar('admin@b.co', 'a')).cookie;
  await pedir('POST', '/api/usuarios', { nombre: 'Pedro', correo: 'pedro@b.co', clave: 'clave-larga' }, admin);
  puerta = (await entrar(' Pedro@B.co ', 'clave-larga')).cookie;
  ev = await evento('Congreso Ñandú'); otro = await evento('Otro');
});
after(async () => { srv.close(); await cerrarLector(); });

test('permisos: público, puerta y administración', async () => {
  assert.equal((await pedir('GET', '/api/eventos')).estado, 401);
  assert.equal((await pedir('GET', `/api/eventos/${ev.id}/asistentes`)).estado, 401);
  assert.equal((await pedir('POST', '/api/eventos', { nombre: 'x' }, puerta)).estado, 403);
  assert.equal((await pedir('GET', `/api/eventos/${ev.id}/exportar.xlsx`, null, puerta)).estado, 403);
  assert.equal((await pedir('GET', '/api/eventos', null, puerta)).estado, 200);
});

test('inscripción pública: tipo forzado, sin duplicados ni fuga del código', async () => {
  const url = `/api/publico/eventos/${ev.slug}/inscripcion`;
  const r = await pedir('POST', url, { nombres: 'Ana', primer_apellido: 'Vera', documento: '12.345.678-5', email: 'a@b.co', tipo: 'VIP' });
  assert.equal(r.estado, 201);
  const c = await pedir('GET', '/api/publico/credencial/' + r.datos.codigo);
  assert.equal(c.datos.tipo, 'General');
  assert.equal(c.datos.documento, undefined);
  const rep = await pedir('POST', url, { nombres: 'Otra', primer_apellido: 'Vera', documento: '123456785', email: 'x@b.co' });
  assert.equal(rep.estado, 409);
  assert.ok(!JSON.stringify(rep.datos).includes(r.datos.codigo));
});

test('ingreso: una sola vez, incluso con dos puertas a la vez', async () => {
  const { codigo } = (await pedir('POST', `/api/eventos/${ev.id}/asistentes`, { nombres: 'Beto', primer_apellido: 'Paz', documento: rut(7000001) }, admin)).datos;
  const url = `/api/eventos/${ev.id}/ingreso`;
  assert.equal((await pedir('POST', `/api/eventos/${otro.id}/ingreso`, { codigo }, puerta)).datos.resultado, 'otro_evento');
  const rs = await Promise.all([1, 2, 3].map(() => pedir('POST', url, { codigo }, puerta)));
  assert.deepEqual(rs.map(r => r.datos.resultado).sort(), ['admitido', 'repetido', 'repetido']);
  assert.equal((await pedir('POST', url, { codigo: 'NOEXISTE' }, puerta)).datos.resultado, 'desconocido');
  assert.equal((await pedir('POST', url, { codigo })).estado, 401);
  const a = (await pedir('GET', `/api/eventos/${ev.id}/asistentes`, null, admin)).datos.asistentes.find(x => x.codigo === codigo);
  await pedir('POST', `/api/eventos/${ev.id}/asistentes/${a.id}/anular-ingreso`, {}, admin);
  assert.equal((await pedir('POST', url, { codigo: codigo.toLowerCase() }, puerta)).datos.resultado, 'admitido');
});

test('aforo y cierre de inscripción', async () => {
  const e = await evento('Chico', { aforo: 1 });
  const url = `/api/publico/eventos/${e.slug}/inscripcion`;
  const p = n => ({ nombres: 'Persona', primer_apellido: 'Paz', documento: rut(8000000 + n), email: 'p@b.co' });
  assert.equal((await pedir('POST', url, p(10))).estado, 201);
  assert.equal((await pedir('POST', url, p(11))).estado, 409);
  const cerrado = await pedir('PUT', `/api/eventos/${e.id}`, { abierto: false }, admin);
  assert.equal(cerrado.datos.aforo, 1);
  assert.equal((await pedir('POST', url, p(12))).estado, 403);
});

test('importar CSV y exportar a Excel', async () => {
  const csv = `\uFEFFNombres;RUT;Correo;Tipo;Primer apellido;Iglesia\r\n"Luis; A";${rut(9001000)};l@b.co;vip;Pérez;Central\r\n=1+1;${rut(9002000)};;;;\r\nRepetido;${rut(9001000)};;;;\r\nMalo;9003000-X;;;;\r\n`;
  const r = await pedir('POST', `/api/eventos/${otro.id}/importar`, { csv }, admin);
  assert.equal(r.datos.agregados, 2); assert.equal(r.datos.repetidos, 1); assert.equal(r.datos.errores.length, 1);
  const filas = await leerExcel(await exportar(otro)), luis = filas.find(f => f[1] === 'Luis; A');
  assert.deepEqual(luis.slice(2, 16), ['Pérez', '', 'Central', '', '', '', '', '', '', '', 'l@b.co', '', 'VIP', 'preinscrito']);
  assert.ok(filas.some(f => f[1] === '=1+1'));
  assert.equal((await pedir('POST', `/api/eventos/${otro.id}/importar`, { csv: 'a,b\n1,2' }, admin)).estado, 400);
});

test('registro manual: validación, presente y permisos', async () => {
  const url = `/api/eventos/${ev.id}/registro-manual`;
  const d = { nombres: 'Rosa', primer_apellido: 'Díaz', segundo_apellido: 'Mora', documento: rut(6000001), iglesia: 'Central', comuna: 'Temuco', region: 'La Araucanía', telefono: '+56 9 1111 1111', tipo: 'VIP', presente: true };
  assert.equal((await pedir('POST', url, d)).estado, 401);
  assert.equal((await pedir('POST', url, { ...d, documento: '12.345.678-9' }, puerta)).estado, 400);
  assert.equal((await pedir('POST', url, { ...d, primer_apellido: '' }, puerta)).estado, 400);
  assert.equal((await pedir('POST', url, d, puerta)).estado, 201);
  assert.equal((await pedir('POST', url, d, puerta)).estado, 409);
  const p = { ...d, documento: rut(6000002), presente: false };
  await pedir('POST', url, p, puerta);
  const { asistentes } = (await pedir('GET', `/api/eventos/${ev.id}/asistentes`, null, puerta)).datos;
  const [a, b] = [d, p].map(x => asistentes.find(y => y.documento === x.documento));
  assert.equal(a.nombre, 'Rosa Díaz Mora'); assert.equal(a.tipo, 'General'); assert.equal(a.origen, 'manual');
  assert.equal(a.comuna, 'Temuco'); assert.ok(a.ingreso); assert.equal(b.ingreso, null);
});

test('cuentas: solo administración, y eliminar o cambiar clave cierra la sesión', async () => {
  assert.equal((await pedir('GET', '/api/usuarios', null, puerta)).estado, 403);
  const nueva = { nombre: 'Luz', correo: 'luz@b.co', clave: 'clave-larga' };
  assert.equal((await pedir('POST', '/api/usuarios', { ...nueva, clave: 'corta' }, admin)).estado, 400);
  assert.equal((await pedir('POST', '/api/usuarios', nueva, admin)).estado, 201);
  assert.equal((await pedir('POST', '/api/usuarios', nueva, admin)).estado, 409);
  const lista = (await pedir('GET', '/api/usuarios', null, admin)).datos;
  assert.ok(!JSON.stringify(lista).includes('clave'));
  const luz = lista.find(x => x.correo === 'luz@b.co'), jefe = lista.find(x => x.principal);
  let c = (await entrar('luz@b.co', 'clave-larga')).cookie;
  const url = `/api/usuarios/${luz.id}/nombre`;
  assert.equal((await pedir('PUT', url, { nombre: 'Intruso' }, c)).estado, 403);
  assert.equal((await pedir('PUT', url, { nombre: ' ' }, admin)).estado, 400);
  assert.equal((await pedir('PUT', url, { nombre: 'Luz Mesa 1' }, admin)).estado, 200);
  assert.equal((await pedir('GET', '/api/yo', null, c)).datos.nombre, 'Luz Mesa 1');
  await pedir('PUT', `/api/usuarios/${luz.id}/clave`, { clave: 'otra-clave' }, admin);
  assert.equal((await pedir('GET', '/api/eventos', null, c)).estado, 401);
  c = (await entrar('luz@b.co', 'otra-clave')).cookie;
  await pedir('DELETE', '/api/usuarios/' + luz.id, null, admin);
  assert.equal((await pedir('GET', '/api/eventos', null, c)).estado, 401);
  assert.equal((await pedir('DELETE', '/api/usuarios/' + jefe.id, null, admin)).estado, 400);
});

test('una base de la primera versión se actualiza sin perder datos', () => {
  const ruta = require('node:path').join(require('node:fs').mkdtempSync(require('node:os').tmpdir() + '/acr-'), 'v1.db');
  const v1 = new DatabaseSync(ruta);
  v1.exec(`CREATE TABLE asistentes (id INTEGER PRIMARY KEY, evento_id INTEGER, codigo TEXT, nombre TEXT, documento TEXT, email TEXT, empresa TEXT, tipo TEXT, creado TEXT, ingreso TEXT);
    INSERT INTO asistentes VALUES (1, 1, 'X', 'Ana Vera', '1', '', 'Central', 'General', '', NULL)`);
  v1.close();
  abrirDB(ruta).close();
  const a = abrirDB(ruta).prepare('SELECT * FROM asistentes').get();
  assert.equal(a.iglesia, 'Central'); assert.equal(a.nombres, 'Ana Vera'); assert.equal(a.origen, 'preinscrito');
});

test('login: se bloquea tras 10 fallos', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await entrar('admin@b.co', 'mal')).estado, 401);
  assert.equal((await entrar('admin@b.co', 'a')).estado, 429);
});

test('RUT: dígito verificador y lectura del QR de la cédula', () => {
  const { normRut, rutDeCedula, verRut } = require('../rut');
  assert.ok(rutValido(normRut('12.345.678-5'))); assert.ok(!rutValido(normRut('12.345.678-9')));
  assert.equal(verRut('123456785'), '12.345.678-5');
  assert.equal(rutDeCedula('https://portal.sidiv.registrocivil.cl/docstatus?RUN=12345678-5&type=CEDULA&serial=1&mrz=2'), '123456785');
  assert.equal(rutDeCedula('KF3GMH34VY'), null);
});

test('QR de inscripción: usa la dirección pública y nunca localhost si hay red', async () => {
  const { ipLocal } = require('../red');
  const d = (await pedir('GET', `/api/eventos/${ev.id}/asistentes`, null, puerta)).datos;
  assert.equal(new URL(d.enlace).hostname, ipLocal() || '127.0.0.1');
  assert.ok(d.enlace.endsWith('/e/' + ev.slug));
  assert.equal((await pedir('GET', `/api/eventos/${ev.id}/qr-inscripcion.svg`)).estado, 401);
  const app = crearApp({ rutaDB: ':memory:', correoAdmin: 'x@b.co', claveAdmin: 'a', urlPublica: 'https://ejemplo.cl/' });
  await app.locals.lista;
  const s = app.listen(0); await new Promise(r => s.once('listening', r));
  const b = 'http://127.0.0.1:' + s.address().port, h = { 'Content-Type': 'application/json' };
  h.cookie = (await fetch(b + '/api/login', { method: 'POST', headers: h, body: '{"correo":"x@b.co","clave":"a"}' })).headers.get('set-cookie').split(';')[0];
  const e = await (await fetch(b + '/api/eventos', { method: 'POST', headers: h, body: '{"nombre":"E","fecha":"2030-01-01T09:00"}' })).json();
  const r = await (await fetch(`${b}/api/eventos/${e.id}/asistentes`, { headers: h })).json();
  s.close();
  assert.equal(r.enlace, 'https://ejemplo.cl/e/' + e.slug); assert.equal(r.soloRed, false);
});

// Cédula dibujada con datos inventados.
const foto = lado => 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, `cedula-ficticia-${lado}.jpg`)).toString('base64');

test('cédula: lee los datos de las fotos, las guarda y solo administración las ve', async () => {
  const cedula = { frente: foto('frente'), dorso: foto('dorso') };
  assert.equal((await pedir('POST', '/api/cedula/leer', cedula)).estado, 401);
  assert.equal((await pedir('POST', '/api/cedula/leer', { frente: cedula.frente }, puerta)).estado, 400);
  assert.equal((await pedir('POST', '/api/cedula/leer', { ...cedula, dorso: 'data:image/jpeg;base64,' + 'A'.repeat(4000) }, puerta)).estado, 400);
  const { estado, datos } = await pedir('POST', '/api/cedula/leer', cedula, puerta);
  assert.equal(estado, 200);
  assert.deepEqual(datos, { documento: '98765433', nombres: 'Juan Carlos Andrés', primer_apellido: 'Soto', segundo_apellido: 'González', distintas: false });

  const url = `/api/eventos/${otro.id}/registro-manual`;
  assert.equal((await pedir('POST', url, { ...datos, telefono: '87654321', cedula: { frente: 'x' } }, puerta)).estado, 400);
  assert.equal((await pedir('POST', url, { ...datos, telefono: '87654321', cedula }, puerta)).estado, 201);
  const lista = async () => (await pedir('GET', `/api/eventos/${otro.id}/asistentes`, null, admin)).datos.asistentes.find(a => a.documento === datos.documento);
  const a = await lista(), de = `/api/eventos/${otro.id}/asistentes/${a.id}/cedula`;
  assert.equal(a.cedula, 1); assert.equal(a.telefono, '+56 9 8765 4321');
  assert.equal((await pedir('GET', de + '/frente', null, puerta)).estado, 403);
  assert.equal((await pedir('GET', `/api/eventos/${ev.id}/asistentes/${a.id}/cedula/frente`, null, admin)).estado, 404);
  const r = await fetch(base + de + '/dorso', { headers: { cookie: admin } });
  assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await r.arrayBuffer()).toString('base64'), cedula.dorso.split(',')[1]);
  assert.equal((await pedir('DELETE', de, null, puerta)).estado, 403);
  assert.equal((await pedir('DELETE', de, null, admin)).estado, 200);
  assert.equal((await lista()).cedula, 0);
  assert.equal((await pedir('POST', url, { ...datos, documento: rut(7000001), cedula }, puerta)).estado, 201);
  const b = (await pedir('GET', `/api/eventos/${otro.id}/asistentes`, null, admin)).datos.asistentes.find(x => x.documento === rut(7000001));
  await pedir('DELETE', `/api/eventos/${otro.id}/asistentes/${b.id}`, null, admin);
  assert.equal((await pedir('GET', `/api/eventos/${otro.id}/asistentes/${b.id}/cedula/frente`, null, admin)).estado, 404);
});

test('cédula: una foto dañada no detiene la plataforma', async () => {
  const mala = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3000)]).toString('base64');
  const r = await pedir('POST', '/api/cedula/leer', { frente: mala, dorso: mala }, puerta);
  assert.equal(r.estado, 200); assert.equal(r.datos.documento, '');
  assert.equal((await pedir('POST', '/api/cedula/leer', { frente: foto('frente'), dorso: foto('dorso') }, puerta)).datos.documento, '98765433');
});

test('cédula: interpreta relleno mal leído, partículas, K y extranjeros', () => {
  const k = [...Array(99)].map((_, i) => String(11000000 + i)).find(n => rutValido(n + 'K'));
  const leer = (l2, l3, frente = '') => interpretar(`INCHL5008000126S42<<<<<<<<<<<<\n${l2}\n${l3}`, frente);
  assert.equal(leer(`9002144F3202148CHL${k}<K<3`, 'DE<LA<FUENTE<SOTO<<ANA<<<<<<<<').documento, k + 'K');
  let r = leer('90O2144F32021 48VEN12345678K5<3', 'DE<LA<FUENTE<SOTO<<ANA<<<KLKLKL');
  assert.deepEqual([r.documento, r.nombres, r.primer_apellido, r.segundo_apellido], ['123456785', 'Ana', 'De la Fuente', 'Soto']);
  r = leer('9002144F3202148CHL12345678<5<3', 'MUNOZ<PENA<K<KMARIA<JOSE<K<K<LKL', 'MUÑOZ\nPEÑA\nMARÍA JOSÉ\nRUN 11.111.111-1');
  assert.deepEqual([r.nombres, r.primer_apellido, r.segundo_apellido, r.distintas], ['María José', 'Muñoz', 'Peña', true]);
  assert.equal(leer('9002144F3202148CHL12345678<9<3', 'X').documento, '');
  r = leer('X', 'MUNOZ<PENA<<MARIAKJOSE<<<<<<<<', 'MUÑOZ\nPEÑA\nMARÍA JOSÉ');
  assert.deepEqual([r.nombres, r.primer_apellido, r.segundo_apellido], ['María José', 'Muñoz', 'Peña']);
  assert.equal(leer('X', 'SOTO<GONZALEZ<<JUAN<LCARLOS<AND', 'SOTO\nGONZÁLEZ\nJUAN CARLOS ANDRÉS').nombres, 'Juan Carlos Andrés');
  r = leer('X', 'PONCE<DE<LEON<ROJAS<<LUCAS<<<<', 'PONCE DE LEÓN\nROJAS\nLUCAS');
  assert.deepEqual([r.primer_apellido, r.segundo_apellido, r.nombres], ['Ponce de León', 'Rojas', 'Lucas']);
  // Otra persona en el frente: no se mezclan los nombres.
  assert.equal(leer('X', 'SOTO<ROJAS<<ANA<MARIA<<<<<<<<<', 'PÉREZ\nLILLO\nJUAN').nombres, 'Ana Maria');
});

test('teléfono: el +56 9 viene puesto y no se duplica', async () => {
  const url = `/api/eventos/${otro.id}/registro-manual`;
  const con = async (n, telefono) => (await pedir('POST', url, { nombres: 'Tel', primer_apellido: 'Prueba', documento: rut(n), telefono }, puerta)).estado;
  for (const [i, t] of ['12345678', '912345678', '+56912345678', '56 9 1234 5678', ''].entries()) assert.equal(await con(7100000 + i, t), 201);
  assert.equal(await con(7100009, '1234'), 400);
  const { asistentes } = (await pedir('GET', `/api/eventos/${otro.id}/asistentes`, null, admin)).datos;
  assert.deepEqual([...new Set(asistentes.filter(a => a.nombres === 'Tel').map(a => a.telefono))].sort(), ['', '+56 9 1234 5678']);
});

test('diseño de la credencial: por evento, general, logo y permisos', async () => {
  const [e1, e2] = [await evento('Diseño uno'), await evento('Diseño dos')], de = e => `/api/eventos/${e.id}/diseno`;
  const ver = async e => (await pedir('GET', de(e), null, admin)).datos.diseno;
  const poner = (e, cuerpo, quien = admin) => pedir('PUT', de(e), cuerpo, quien);
  const original = await ver(e1);
  assert.equal(original.color_fondo, '#1d3470'); assert.equal(original.logo, 'original');
  assert.equal((await pedir('GET', de(e1))).estado, 401);
  assert.equal((await poner(e1, { diseno: {} }, puerta)).estado, 403);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  for (const logo of ['data:image/svg+xml;base64,AAAA', 'data:image/png;base64,AAAAAAAAAAAA']) assert.equal((await poner(e1, { diseno: original, logo })).estado, 400);

  const d = (await poner(e1, { logo: png, diseno: { ...original, titulo: 'Retiro', color_fondo: '#ff0000', color_linea: 'red;}', otro: 1, tipos: { ...original.tipos, VIP: { nombre: 'Pastor', color: '#00FF00' } } } })).datos.diseno;
  assert.equal(d.titulo, 'Retiro'); assert.equal(d.color_fondo, '#ff0000'); assert.equal(d.color_linea, '#cca200'); assert.equal(d.otro, undefined);
  assert.deepEqual(d.tipos.VIP, { nombre: 'Pastor', color: '#00ff00' });
  assert.deepEqual(await ver(e2), original);
  const url = '/api/publico/logo/' + d.logo;
  assert.equal((await fetch(base + url)).headers.get('content-type'), 'image/png');
  // Editar el evento no borra su diseño, y la credencial pública lo muestra.
  await pedir('PUT', '/api/eventos/' + e1.id, { nombre: 'Diseño 1' }, admin);
  const { codigo } = (await pedir('POST', `/api/eventos/${e1.id}/asistentes`, { nombres: 'Ana', primer_apellido: 'Paz', documento: rut(7200001) }, admin)).datos;
  assert.deepEqual((await pedir('GET', '/api/publico/credencial/' + codigo)).datos.evento.diseno, d);

  await poner(e2, { diseno: { ...original, titulo: 'Propio' } });
  await poner(e1, { diseno: d, todos: true });
  assert.deepEqual(await ver(e2), d);
  assert.deepEqual(await ver(await evento('Nuevo')), d);
  await poner(e1, { diseno: original, todos: true });
  assert.deepEqual(await ver(e2), original);
  assert.equal((await fetch(base + url)).status, 404); // el logo sin uso se borra
});

test('completar por RUT: usa listas y eventos anteriores, solo para el equipo', async () => {
  const [viejo, nuevo] = [await evento('Año pasado'), await evento('Este año')], r = rut(7300001);
  const buscar = (documento, quien) => pedir('POST', '/api/personas/buscar', { documento }, quien);
  assert.equal((await buscar(r)).estado, 401);
  assert.equal((await buscar(r, puerta)).datos.persona, null);
  assert.equal((await buscar('123', puerta)).datos.persona, null);
  const csv = `RUT;Nombres;Primer apellido;Segundo apellido;Iglesia;Comuna;Región;Correo electrónico;Teléfono\n${r};Ana María;Muñoz;Peña;Central;Frutillar;Los Lagos;ana@example.com;+56912345678`;
  assert.equal((await pedir('POST', `/api/eventos/${viejo.id}/importar`, { csv }, admin)).datos.agregados, 1);
  const datos = { nombres: 'Ana María', primer_apellido: 'Muñoz', segundo_apellido: 'Peña', iglesia: 'Central', comuna: 'Frutillar', region: 'Los Lagos', cargo: '', templo_anexo: '', grupo: '', email: 'ana@example.com', telefono: '+56 9 1234 5678' };
  assert.deepEqual((await buscar(r, puerta)).datos.persona, datos);
  // Lo más reciente manda, sin perder lo que esta vez quedó vacío.
  await new Promise(ok => setTimeout(ok, 5));
  assert.equal((await pedir('POST', `/api/eventos/${nuevo.id}/registro-manual`, { documento: r, nombres: 'Ana', primer_apellido: 'Muñoz', iglesia: 'Norte' }, puerta)).estado, 201);
  assert.deepEqual((await buscar(r, puerta)).datos.persona, { ...datos, nombres: 'Ana', segundo_apellido: '', iglesia: 'Norte' });
});

test('cargo y templo anexo: opcionales, se guardan, exportan, importan y completan por RUT', async () => {
  const [e1, e2] = [await evento('Cargos'), await evento('Cargos 2')], r = rut(7400001), cargo = 'Diácono', templo_anexo = 'Templo Anexo Paraguay';
  const manual = (documento, mas) => pedir('POST', `/api/eventos/${e1.id}/registro-manual`, { documento, nombres: 'Luis', primer_apellido: 'Rojas', ...mas }, puerta);
  assert.equal((await manual(r, { cargo, templo_anexo })).estado, 201);
  assert.equal((await manual(rut(7400002))).estado, 201);
  const { persona } = (await pedir('POST', '/api/personas/buscar', { documento: r }, puerta)).datos;
  assert.equal(persona.cargo, cargo); assert.equal(persona.templo_anexo, templo_anexo);
  assert.equal((await importarExcel(e2, await exportar(e1))).datos.agregados, 2);
  const a = (await pedir('GET', `/api/eventos/${e2.id}/asistentes`, undefined, admin)).datos.asistentes.find(x => x.cargo);
  assert.equal(a.cargo, cargo); assert.equal(a.templo_anexo, templo_anexo);
});

test('campos: un evento nuevo pide solo el correo; uno anterior conserva los suyos', async () => {
  const [nuevo, viejo] = [await eventoNuevo('Campos nuevos'), await evento('Campos de antes')];
  const visibles = c => Object.keys(c).filter(k => c[k] !== 'oculto');
  const publico = async e => (await pedir('GET', '/api/publico/eventos/' + e.slug)).datos.campos;
  const n = (await lista(nuevo)).evento, v = (await lista(viejo)).evento;
  for (const c of [n.campos, n.campos_agregar, await publico(nuevo)]) { assert.deepEqual(visibles(c), ['email']); assert.equal(c.email, 'obligatorio'); }
  const base = ['segundo_apellido', 'iglesia', 'comuna', 'region', 'email', 'telefono'];
  assert.deepEqual(visibles(await publico(viejo)), base); assert.equal((await publico(viejo)).email, 'obligatorio');
  assert.deepEqual(visibles(v.campos_agregar), base);
  assert.deepEqual(visibles(v.campos), ['segundo_apellido', 'iglesia', 'comuna', 'region', 'cargo', 'templo_anexo', 'email', 'telefono']);
  assert.equal(v.campos.email, 'opcional'); assert.equal(v.campos_propios, false);
  // Editar un evento anterior no cambia sus campos.
  await pedir('PUT', '/api/eventos/' + viejo.id, { nombre: 'Renombrado', campos: { grupo: 'obligatorio' } }, admin);
  assert.deepEqual((await lista(viejo)).evento.campos, v.campos);
});

test('campos: obligatorios, ocultos y observación en los tres formularios', async () => {
  const campos = { iglesia: 'obligatorio', grupo: 'opcional', movilizacion: 'obligatorio' };
  const e = await eventoNuevo('Campos elegidos', { campos }), d = { nombres: 'Eva', primer_apellido: 'Paz', email: 'e@b.co', iglesia: 'Central', movilizacion: 'No' };
  assert.equal((await pedir('POST', '/api/eventos', { nombre: 'x', fecha: '2030-05-10T09:00', campos: { iglesia: 'otro' } }, admin)).estado, 400);
  const rutas = [[`/api/publico/eventos/${e.slug}/inscripcion`], [`/api/eventos/${e.id}/registro-manual`, puerta], [`/api/eventos/${e.id}/asistentes`, admin]];
  for (const [i, [url, quien]] of rutas.entries()) {
    const enviar = mas => pedir('POST', url, { ...d, documento: rut(7500001 + i), ...mas }, quien);
    for (const falta of ['email', 'iglesia', 'movilizacion']) assert.equal((await enviar({ [falta]: '' })).estado, 400);
    assert.equal((await enviar({ movilizacion: 'quizás' })).estado, 400);
    assert.equal((await enviar({ grupo: 'Coro', observacion: 'Necesita traslado', comuna: 'Oculta' })).estado, 201);
    const a = (await lista(e)).asistentes.find(x => x.documento === rut(7500001 + i));
    assert.deepEqual([a.grupo, a.movilizacion, a.observacion, a.comuna], ['Coro', 'No', 'Necesita traslado', '']);
  }
  await pedir('POST', rutas[1][0], { ...d, documento: rut(7500009), movilizacion: 'Sí', observacion: 'sobra' }, puerta);
  const a = (await lista(e)).asistentes.find(x => x.documento === rut(7500009));
  assert.deepEqual([a.movilizacion, a.observacion], ['Sí', '']);

  // Ocultar no borra lo guardado, y cerrar la inscripción no toca los campos.
  await pedir('PUT', '/api/eventos/' + e.id, { campos: { grupo: 'oculto', movilizacion: 'oculto' } }, admin);
  await pedir('PUT', '/api/eventos/' + e.id, { abierto: false }, admin);
  const { evento: ahora, asistentes } = await lista(e);
  assert.deepEqual([ahora.campos.grupo, ahora.campos.movilizacion, ahora.campos.iglesia], ['oculto', 'oculto', 'obligatorio']);
  assert.equal(asistentes.filter(x => x.grupo === 'Coro' && x.observacion === 'Necesita traslado').length, 3);
});

test('Excel: formato, y lo exportado se vuelve a importar completo', async () => {
  const [e1, e2] = [await eventoNuevo('Excel uno', { campos: Object.fromEntries(['segundo_apellido', 'iglesia', 'comuna', 'region', 'cargo', 'templo_anexo', 'grupo', 'movilizacion', 'telefono'].map(k => [k, 'opcional'])) }), await eventoNuevo('Excel dos')];
  const d = { documento: rut(7600001), nombres: 'Ñandú', primer_apellido: 'Paz', segundo_apellido: 'Gil', iglesia: 'Central', comuna: 'Frutillar', region: 'Los Lagos', cargo: '=1+1', templo_anexo: 'Templo Anexo Paraguay', grupo: 'Coro; jóvenes', movilizacion: 'No', observacion: 'Viene "en bus" <tarde> & solo', email: 'n@b.co', telefono: '12345678', presente: true };
  assert.equal((await pedir('POST', `/api/eventos/${e1.id}/registro-manual`, d, puerta)).estado, 201);
  bd.prepare('UPDATE asistentes SET ingreso = ? WHERE evento_id = ?').run('2030-01-02T02:30:00.000Z', e1.id);
  const datos = await exportar(e1), libro = new ExcelJS.Workbook();
  await libro.xlsx.load(datos);
  const hoja = libro.worksheets[0];
  assert.ok(hoja.getCell('A1').font.bold); assert.equal(hoja.autoFilter, 'A1:S2'); assert.equal(hoja.views[0].ySplit, 1);
  assert.ok(hoja.getColumn(12).width > 25);
  assert.equal(hoja.getCell('H2').value, '=1+1'); // texto, no fórmula
  assert.equal(hoja.getCell('S2').value.toISOString(), '2030-01-01T23:30:00.000Z'); // hora de Chile
  assert.deepEqual((await importarExcel(e2, datos)).datos, { agregados: 1, repetidos: 0, errores: [] });
  const [a] = (await lista(e2)).asistentes, [b] = (await lista(e1)).asistentes;
  for (const k of ['nombre', 'documento', 'segundo_apellido', 'iglesia', 'comuna', 'region', 'cargo', 'templo_anexo', 'grupo', 'movilizacion', 'observacion', 'email', 'telefono', 'tipo']) assert.equal(a[k], b[k], k);
  assert.equal(a.observacion, d.observacion); assert.equal(a.ingreso, null);

  // Una lista hecha a mano: RUT como número, correo como enlace y texto con formato.
  const mano = new ExcelJS.Workbook(), h = mano.addWorksheet('Hoja1');
  h.addRow(['Nombres', 'RUT', 'Correo', 'Movilización propia']);
  h.addRow([{ richText: [{ text: 'Ana ' }, { text: 'María' }] }, 123456785, { text: 'a@b.co', hyperlink: 'mailto:a@b.co' }, 'si']);
  h.addRow(['Mal', rut(7600003), '', 'tal vez']);
  const r = (await importarExcel(e2, Buffer.from(await mano.xlsx.writeBuffer()))).datos;
  assert.equal(r.agregados, 1); assert.equal(r.errores.length, 1);
  const ana = (await lista(e2)).asistentes.find(x => x.documento === '123456785');
  assert.deepEqual([ana.nombres, ana.email, ana.movilizacion], ['Ana María', 'a@b.co', 'Sí']);
  assert.equal((await importarExcel(e2, Buffer.from('PK no es un Excel'))).estado, 400);
});

test('templo: Matriz o Anexo, y el anexo pide cuál', async () => {
  const [e, e2, oculto] = [await eventoNuevo('Templos', { campos: { templo_anexo: 'obligatorio' } }), await eventoNuevo('Templos 2'), await eventoNuevo('Sin templo')];
  const enviar = (ev, n, mas) => pedir('POST', `/api/publico/eventos/${ev.slug}/inscripcion`, { nombres: 'Eva', primer_apellido: 'Paz', email: 'e@b.co', documento: rut(7700000 + n), ...mas });
  assert.equal((await enviar(e, 1, {})).estado, 400);
  assert.equal((await enviar(e, 1, { templo: 'Templo Anexo' })).estado, 400);
  assert.equal((await enviar(e, 1, { templo: 'Templo Matriz' })).estado, 201);
  assert.equal((await enviar(e, 2, { templo: 'Templo Anexo', templo_anexo: 'Templo Anexo Paraguay' })).estado, 201);
  assert.equal((await enviar(oculto, 3, { templo: 'Templo Matriz' })).estado, 201);
  assert.equal((await lista(oculto)).asistentes[0].templo_anexo, '');
  assert.equal((await importarExcel(e2, await exportar(e))).datos.agregados, 2);
  for (const x of [e, e2]) assert.deepEqual((await lista(x)).asistentes.map(a => a.templo_anexo).sort(), ['Templo Anexo Paraguay', 'Templo Matriz']);
  // Una lista exportada antes, con el título «Templo Anexo», sigue sirviendo.
  const csv = `rut;nombres;Templo Anexo\n${rut(7700009)};Leo;Templo Anexo Pedernal`;
  await pedir('POST', `/api/eventos/${e2.id}/importar`, { csv }, admin);
  assert.ok((await lista(e2)).asistentes.some(a => a.templo_anexo === 'Templo Anexo Pedernal'));
});
