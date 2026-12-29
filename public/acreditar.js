let evento = null, asistentes = [], filtro = 'todos', ocupado = false;
let cedula = null, soltarCedula = () => {}; // fotos de la cédula de quien se está registrando
const plano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fallo = e => { $('#error').textContent = e?.message || ''; };
const buscador = $('#buscador input'), form = $('#manual form'), campoRut = () => form.elements.documento;

// ---------- 1. Elegir evento ----------
async function elegirEvento() {
  const eventos = await api('GET', '/api/eventos');
  evento = null; history.replaceState(null, '', '/acreditar');
  $('#paso-acreditar').hidden = $('#cambiar').hidden = true;
  $('#paso-evento').hidden = false;
  $('#eventos').innerHTML = eventos.map(e => `<button data-id="${e.id}"><div>${esc(e.nombre)}<br><span class="suave">${esc([fechaEvento(e.fecha), e.lugar].filter(Boolean).join(' · '))}</span></div><span class="nowrap">${e.inscritos} inscritos</span></button>`).join('')
    || '<p class="panel vacio">Aún no hay eventos. Administración debe crear el primero.</p>';
}
async function abrirEvento(id) {
  const d = await api('GET', `/api/eventos/${encodeURIComponent(id)}/asistentes`);
  evento = d.evento; asistentes = d.asistentes; fallo();
  history.replaceState(null, '', '/acreditar?evento=' + evento.id);
  $('#titulo').textContent = evento.nombre;
  $('#detalle').textContent = [fechaEvento(evento.fecha), evento.lugar].filter(Boolean).join(' · ');
  $('#paso-evento').hidden = true;
  $('#paso-acreditar').hidden = $('#cambiar').hidden = false;
  modo(null); form.reset(); ponerCampos(form, evento.campos); soltarCedula(); buscador.value = ''; filtro = 'todos'; avisos(); pintar();
}
$('#eventos').onclick = e => { const b = e.target.closest('[data-id]'); if (b) abrirEvento(b.dataset.id).catch(fallo); };
$('#cambiar').onclick = () => elegirEvento().catch(fallo);

async function refrescar() {
  if (!evento) return;
  const id = evento.id, d = await api('GET', `/api/eventos/${id}/asistentes`);
  if (evento?.id !== id) return;
  const cambio = JSON.stringify(d.asistentes) !== JSON.stringify(asistentes);
  asistentes = d.asistentes; fallo();
  // Administración cambió los campos del evento: se actualizan sin perder lo escrito.
  if (JSON.stringify(d.evento.campos) !== JSON.stringify(evento.campos)) ponerCampos(form, d.evento.campos);
  evento = d.evento;
  if (cambio) pintar();
}

// ---------- 2. Pre-inscritos o registro manual ----------
function modo(m) {
  document.querySelectorAll('[data-modo]').forEach(b => b.setAttribute('aria-pressed', b.dataset.modo === m));
  $('#pre').hidden = m !== 'pre'; $('#manual').hidden = m !== 'manual'; $('#elige').hidden = !!m;
}
document.querySelectorAll('[data-modo]').forEach(b => { b.onclick = () => modo(b.dataset.modo); });
document.querySelectorAll('[data-filtro]').forEach(b => { b.onclick = () => { filtro = b.dataset.filtro; pintar(); }; });

function coincidencias() {
  const b = plano(buscador.value.trim());
  // El RUT se encuentra escrito con o sin puntos y guion.
  const r = /^[\d.\-\sk]+$/.test(b) ? normRut(b) : '';
  return asistentes.filter(a => plano(a.nombre).includes(b) || (r && a.documento.includes(r)) || (b && a.codigo.toLowerCase() === b));
}
function pintar() {
  const presentes = asistentes.filter(a => a.ingreso).length;
  const n = { todos: asistentes.length, pendientes: asistentes.length - presentes, presentes };
  document.querySelectorAll('[data-filtro]').forEach(b => {
    const f = b.dataset.filtro;
    b.textContent = `${f[0].toUpperCase()}${f.slice(1)} (${n[f]})`;
    b.setAttribute('aria-pressed', f === filtro);
  });
  const ver = coincidencias().filter(a => filtro === 'todos' || (filtro === 'presentes') === !!a.ingreso);
  $('#lista').innerHTML = ver.map(a => `<li><div><strong>${esc(a.nombre)}</strong><br>
      <span class="suave">${esc([verRut(a.documento), a.iglesia, a.origen === 'manual' && 'registro manual'].filter(Boolean).join(' · '))}</span></div>
    ${a.ingreso ? `<span class="dentro">✓ Presente<br>${esc(hora(a.ingreso))}</span>` : `<button class="nowrap" data-codigo="${esc(a.codigo)}">Marcar presente</button>`}</li>`).join('');
  $('#vacio').hidden = ver.length > 0;
  $('#vacio').textContent = !asistentes.length ? 'Todavía no hay inscritos en este evento.' : buscador.value.trim() ? 'Nadie coincide con la búsqueda en esta lista.' : 'No hay nadie en esta lista.';
}
buscador.oninput = pintar;
$('#lista').onclick = e => { const c = e.target.dataset.codigo; if (c) { e.target.disabled = true; registrar(c, true); } };
// Los lectores USB escriben el código y pulsan Enter.
$('#buscador').onsubmit = e => { e.preventDefault(); const t = buscador.value.trim(); if (t) leido(t, true); };

// ---------- Marcar presente ----------
let cierre, ultimo = { texto: '', t: 0 };
const resultado = $('#d-resultado');
function mostrar(clase, estado, quien, mas, ms) {
  clearTimeout(cierre);
  resultado.className = clase;
  resultado.querySelector('.estado').textContent = estado;
  resultado.querySelector('.quien').textContent = quien;
  resultado.querySelector('.mas').textContent = mas;
  if (!resultado.open) resultado.showModal();
  if (ms) cierre = setTimeout(() => resultado.close(), ms);
}
resultado.querySelector('button').onclick = () => resultado.close();
resultado.onclose = () => { clearTimeout(cierre); ultimo.t = Date.now(); };

async function registrar(codigo, desdeLista) {
  if (ocupado) return;
  ocupado = true;
  try {
    const { resultado: r, asistente: a } = await api('POST', `/api/eventos/${evento.id}/ingreso`, { codigo });
    if (r === 'admitido') {
      navigator.vibrate?.(80);
      if (!desdeLista) mostrar('admitido', '✓ Presente', a.nombre, [a.tipo, a.iglesia].filter(Boolean).join(' · '), 2500);
    } else {
      navigator.vibrate?.([120, 80, 120]);
      // Los rechazos se quedan en pantalla hasta que alguien los lea.
      if (r === 'repetido') mostrar('repetido', '⚠ Ya estaba presente', a.nombre, `Ingresó: ${hora(a.ingreso)}. RUT: ${verRut(a.documento)}`);
      else if (r === 'otro_evento') mostrar('negado', '✕ No puede ingresar', 'Es de otro evento', 'Revisa que elegiste el evento correcto.');
      else mostrar('negado', '✕ No puede ingresar', 'Código desconocido', 'Búscalo por nombre o RUT.');
    }
    await refrescar().catch(fallo);
  } catch (e) { mostrar('negado', '✕ Sin confirmar', 'No se pudo comprobar', e.message); }
  finally { ocupado = false; pintar(); }
}

// Interpreta un QR (o lo escrito por un lector USB) en la sección Pre-inscritos.
function leido(t, tecleado) {
  const rut = rutDeCedula(t);
  if (rut) { $('#d-camara').close(); buscador.value = verRut(rut); filtro = 'todos'; pintar(); }
  else if (!tecleado || asistentes.some(a => a.codigo === t.toUpperCase())) { if (tecleado) buscador.value = ''; registrar(t); }
}

// ---------- Registro manual ----------
$('#campos').innerHTML = camposPersona();
cuidarRut(campoRut());
const completar = completarPorRut(form, $('#completado'), rut => asistentes.some(a => a.documento === rut));
function avisos() {
  $('#listo').hidden = true;
  const r = normRut(campoRut().value), a = r && asistentes.find(x => x.documento === r);
  $('#ya-esta').hidden = !a;
  if (a) $('#ya-esta').innerHTML = `<p><strong>${esc(a.nombre)}</strong> ya está inscrito en este evento${a.ingreso ? ' y figura presente' : ''}.</p><button type="button">Ver en Pre-inscritos</button>`;
}
campoRut().addEventListener('input', avisos);
$('#ya-esta').onclick = e => {
  if (e.target.tagName !== 'BUTTON') return;
  buscador.value = campoRut().value; filtro = 'todos'; form.reset(); soltarCedula(); avisos(); pintar(); modo('pre');
};
alEnviar(form, async d => {
  const presente = $('#presente').checked;
  const { nombre } = await api('POST', `/api/eventos/${evento.id}/registro-manual`, { ...d, presente, cedula });
  const conFotos = !!cedula;
  form.reset(); soltarCedula(); avisos();
  $('#listo').innerHTML = `<p><strong>${esc(nombre)}</strong> quedó registrado${presente ? ' y presente' : ''}.${conFotos ? ' Su cédula quedó guardada.' : ''}</p>`;
  $('#listo').hidden = false; $('#listo').scrollIntoView({ block: 'center' });
  await refrescar().catch(fallo);
});

// ---------- Cámara ----------
const camara = $('#d-camara'), video = $('#d-camara video'), errorCamara = e => { camara.querySelector('.error').textContent = e; };
const lienzo = document.createElement('canvas'), ctx = lienzo.getContext('2d', { willReadFrequently: true });
let alLeer = null, turno = 0;

async function abrirCamara(titulo, ayuda, accion) {
  const mio = ++turno;
  alLeer = accion; ultimo = { texto: '', t: 0 };
  camara.querySelector('h2').textContent = titulo; $('#ayuda-camara').textContent = ayuda; errorCamara('');
  camara.showModal();
  if (!navigator.mediaDevices?.getUserMedia) return errorCamara('La cámara solo funciona si la página se abre con HTTPS. Mientras tanto, escribe los datos.');
  try {
    const flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    // Si se cerró la ventana mientras se pedía permiso, no dejar la cámara encendida.
    if (mio !== turno) return flujo.getTracks().forEach(p => p.stop());
    video.srcObject = flujo;
    await video.play();
    leer(mio);
  } catch (e) {
    if (mio !== turno) return;
    errorCamara(e.name === 'NotAllowedError' ? 'El navegador bloqueó la cámara. Permite su uso en los ajustes del sitio y vuelve a intentarlo.'
      : 'No se pudo abrir la cámara. Comprueba que ninguna otra app la esté usando.');
  }
}
camara.onclose = () => { turno++; video.srcObject?.getTracks().forEach(p => p.stop()); video.srcObject = null; };
$('#cerrar-camara').onclick = () => camara.close();

function leer(mio) {
  if (mio !== turno) return;
  if (!ocupado && !resultado.open && video.videoWidth) {
    // Recorta el cuadrado central, que es lo que se ve en el visor.
    const lado = Math.min(video.videoWidth, video.videoHeight), n = Math.min(lado, 800);
    lienzo.width = lienzo.height = n;
    ctx.drawImage(video, (video.videoWidth - lado) / 2, (video.videoHeight - lado) / 2, lado, lado, 0, 0, n, n);
    const t = jsQR(ctx.getImageData(0, 0, n, n).data, n, n)?.data;
    if (t) {
      // El mismo código sigue frente a la cámara: no procesarlo de nuevo.
      const mismo = t === ultimo.texto && Date.now() - ultimo.t < 3000;
      ultimo = { texto: t, t: Date.now() };
      if (!mismo) alLeer(t);
    }
  }
  setTimeout(() => leer(mio), 120);
}

$('#escanear').onclick = () => abrirCamara('Escanear', 'Apunta al código QR de la credencial.', t => leido(t));

// ---------- Fotos de la cédula ----------
const dCedula = $('#d-cedula'), videoCedula = dCedula.querySelector('video'), archivo = $('#elegir-foto input');
const LADOS = [['frente', 'Frente de la cédula', 'el lado que tiene la foto'], ['dorso', 'Parte de atrás', 'el lado que tiene las letras con <<<']];
const errorCedula = t => { dCedula.querySelector('.error').textContent = t; };
let tomadas = {}, porTomar = [], turnoCedula = 0;

soltarCedula = () => { cedula = null; turnoCedula++; $('#fotos').hidden = $('#leida').hidden = true; $('#fotos').innerHTML = ''; $('#foto-cedula').textContent = 'Fotografiar cédula de identidad'; $('#foto-cedula').disabled = false; };

function pedirLado() {
  const [lado, titulo, cual] = porTomar[0];
  $('#paso-cedula').textContent = porTomar.length === 2 ? 'Foto 1 de 2' : 'Foto 2 de 2';
  dCedula.querySelector('h2').textContent = titulo;
  $('#ayuda-cedula').textContent = `Muestra ${cual}. Que la cédula ocupe casi toda la imagen, derecha y sin reflejos.`;
  $('#visor-cedula').dataset.lado = lado; errorCedula('');
}

async function iniciarCedula() {
  const mio = ++turnoCedula;
  tomadas = {}; porTomar = [...LADOS]; pedirLado();
  $('#visor-cedula').hidden = $('#tomar').hidden = true;
  $('#elegir-foto span').textContent = 'Usar una foto';
  dCedula.showModal();
  // En un teléfono sin HTTPS no hay cámara dentro de la página, pero sí se puede abrir la del teléfono.
  if (!navigator.mediaDevices?.getUserMedia) { $('#elegir-foto span').textContent = 'Abrir la cámara'; return; }
  try {
    const flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (mio !== turnoCedula || !dCedula.open) return flujo.getTracks().forEach(p => p.stop());
    videoCedula.srcObject = flujo;
    $('#visor-cedula').hidden = $('#tomar').hidden = false;
    await videoCedula.play();
    $('#tomar').focus();
  } catch (e) {
    if (mio === turnoCedula) errorCedula(e.name === 'NotAllowedError' ? 'El navegador bloqueó la cámara. Permite su uso en los ajustes del sitio, o usa una foto ya tomada.' : 'No se pudo abrir la cámara. Puedes usar una foto ya tomada.');
  }
}
dCedula.onclose = () => { videoCedula.srcObject?.getTracks().forEach(p => p.stop()); videoCedula.srcObject = null; };
$('#foto-cedula').onclick = iniciarCedula;
$('#cancelar-cedula').onclick = () => dCedula.close();

// Reduce la foto a un tamaño que se lee bien y ocupa poco.
function aJPEG(origen, x, y, ancho, alto) {
  const k = Math.min(1, 1600 / Math.max(ancho, alto)), c = document.createElement('canvas');
  c.width = Math.round(ancho * k); c.height = Math.round(alto * k);
  c.getContext('2d').drawImage(origen, x, y, ancho, alto, 0, 0, c.width, c.height);
  let foto, calidad = .88;
  do { foto = c.toDataURL('image/jpeg', calidad); calidad -= .12; } while (foto.length > 1.2e6 && calidad > .3);
  return foto;
}

$('#tomar').onclick = () => {
  const { videoWidth: w, videoHeight: h } = videoCedula;
  if (!w) return errorCedula('La cámara aún se está preparando. Espera un segundo.');
  // Guarda exactamente lo que se ve en el visor.
  const v = $('#visor-cedula'), forma = v.clientWidth / v.clientHeight;
  const ancho = Math.min(w, h * forma), alto = ancho / forma;
  recibir(aJPEG(videoCedula, (w - ancho) / 2, (h - alto) / 2, ancho, alto));
};
archivo.onchange = async () => {
  const f = archivo.files[0]; archivo.value = '';
  if (!f) return;
  try { const i = await createImageBitmap(f); recibir(aJPEG(i, 0, 0, i.width, i.height)); }
  catch { errorCedula('No se pudo abrir esa imagen. Usa una foto JPG o PNG.'); }
};

function recibir(foto) {
  if (!porTomar.length) return;
  tomadas[porTomar.shift()[0]] = foto;
  if (porTomar.length) return pedirLado();
  dCedula.close();
  leerFotos(tomadas);
}

async function leerFotos(fotos) {
  soltarCedula();
  const mio = turnoCedula, nota = $('#leida');
  $('#listo').hidden = true;
  cedula = fotos;
  $('#fotos').innerHTML = LADOS.map(([l, t]) => `<img src="${fotos[l]}" alt="${t}">`).join('');
  $('#fotos').hidden = nota.hidden = false;
  nota.className = 'nota'; nota.textContent = 'Leyendo la cédula…'; $('#foto-cedula').disabled = true;
  let d = {}, error = '';
  try { d = await api('POST', '/api/cedula/leer', fotos); } catch (e) { error = e.message; }
  if (mio !== turnoCedula) return;
  $('#foto-cedula').disabled = false; $('#foto-cedula').textContent = 'Repetir fotos';
  const campos = { documento: 'el RUT', nombres: 'los nombres', primer_apellido: 'el primer apellido' }, faltan = [];
  // Lo leído reemplaza lo de una foto anterior; lo que no se leyó queda vacío para no mezclar personas.
  if (!error) for (const k of ['documento', 'nombres', 'primer_apellido', 'segundo_apellido']) {
    form.elements[k].value = k === 'documento' ? verRut(d[k] || '') : d[k] || '';
    form.elements[k].setCustomValidity('');
    if (!d[k] && campos[k]) faltan.push(campos[k]);
  }
  avisos(); completar();
  const bien = !error && !faltan.length && !d.distintas;
  nota.className = bien ? 'nota bien' : 'nota';
  nota.textContent = error ? `${error} Las fotos siguen aquí: puedes repetirlas o escribir los datos.`
    : d.distintas ? 'El RUT del frente no coincide con el de atrás. Revisa que ambas fotos sean de la misma cédula.'
    : faltan.length ? `No se pudo leer ${faltan.join(', ')}. Repite las fotos más cerca y sin reflejos, o escríbelo.`
    : 'Datos leídos. Revísalos antes de registrar.';
  nota.scrollIntoView({ block: 'nearest' });
}

// ---------- Inicio ----------
$('#salir').onclick = async () => { await api('POST', '/api/logout').catch(() => {}); location.href = '/entrar'; };
(async () => {
  const yo = await api('GET', '/api/yo');
  $('#quien-soy').textContent = yo.nombre || ''; $('#usuario').hidden = !yo.nombre; $('#ir-admin').hidden = yo.rol !== 'admin';
  const id = new URLSearchParams(location.search).get('evento');
  if (id) await abrirEvento(id).catch(() => elegirEvento()); else await elegirEvento();
})().catch(fallo);
setInterval(() => { if (evento && !document.hidden && !ocupado) refrescar().catch(fallo); }, 10000);
