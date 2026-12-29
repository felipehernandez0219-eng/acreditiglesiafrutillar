let eventos = [], actual = null, enlace = '', asistentes = [];
const vista = $('#vista');
const fallo = e => { $('#error').textContent = e?.message || ''; };

async function cargarEventos(elegir) {
  eventos = await api('GET', '/api/eventos');
  $('#sin-eventos').hidden = eventos.length > 0;
  vista.hidden = !eventos.length;
  $('.elegir').hidden = !eventos.length;
  if (!eventos.length) return;
  $('#evento').innerHTML = eventos.map(e => `<option value="${e.id}">${esc(e.nombre)}</option>`).join('');
  const id = Number(elegir ?? localStorage.getItem('evento'));
  $('#evento').value = (eventos.find(e => e.id === id) || eventos[0]).id;
  await cargar();
}

async function cargar() {
  const id = $('#evento').value;
  if (!id) return;
  const d = await api('GET', `/api/eventos/${id}/asistentes`);
  if (id !== $('#evento').value) return; // se cambió de evento mientras cargaba
  localStorage.setItem('evento', id);
  actual = d.evento; enlace = d.enlace; asistentes = d.asistentes;
  if (!$('#d-persona select').options.length) $('#d-persona select').innerHTML = d.tipos.map(t => `<option>${t}</option>`).join('');
  pintar(); fallo();
}

function pintar() {
  const dentro = asistentes.filter(a => a.ingreso).length;
  $('#nombre').textContent = actual.nombre;
  $('#detalle').textContent = [fechaEvento(actual.fecha), actual.lugar, actual.aforo && `aforo ${actual.aforo}`].filter(Boolean).join(' · ');
  $('#ir-puerta').href = '/acreditar?evento=' + actual.id;
  $('#ingresos').textContent = dentro;
  $('#de-inscritos').textContent = `ingresaron, de ${asistentes.length} inscritos`;
  $('#barra').max = asistentes.length || 1; $('#barra').value = dentro;
  $('#estado-inscripcion').textContent = actual.abierto ? 'Inscripción pública abierta' : 'Inscripción pública cerrada';
  $('#enlace').textContent = $('#enlace').href = enlace;
  $('#ver-qr').href = '/cartel?evento=' + actual.id;
  $('#abrir-cerrar').textContent = actual.abierto ? 'Cerrar inscripción' : 'Abrir inscripción';
  $('#exportar').href = `/api/eventos/${actual.id}/exportar.xlsx`;
  $('#imprimir').href = '/imprimir?evento=' + actual.id;
  $('#disenar').href = '/diseno?evento=' + actual.id;
  pintarFilas();
}

const plano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function pintarFilas() {
  const b = plano($('#buscar').value.trim()), f = $('#filtro').value;
  const ver = asistentes.filter(a => (!f || (f === 'si') === !!a.ingreso) && plano(`${a.nombre} ${a.documento} ${verRut(a.documento)} ${a.iglesia} ${a.grupo} ${a.codigo}`).includes(b));
  $('#filas').innerHTML = ver.map(a => `<tr>
    <td>${esc(a.nombre)}<div class="sub">${esc([a.cargo, a.iglesia, a.templo_anexo, a.grupo, a.comuna, a.email, a.movilizacion && `Movilización propia: ${a.movilizacion}${a.observacion && ` (${a.observacion})`}`].filter(Boolean).join(' · '))}</div></td>
    <td class="nowrap rut">${esc(verRut(a.documento))}</td><td><span class="tipo ${esc(a.tipo)}">${esc(a.tipo)}</span></td>
    <td>${a.ingreso ? `<span class="dentro">✓ ${esc(hora(a.ingreso))}</span>` : '<span class="suave">Pendiente</span>'}</td>
    <td class="acciones"><a class="boton" href="/c/${esc(a.codigo)}" target="_blank">Credencial</a>${a.cedula ? `<button class="texto" data-cedula="${a.id}">Cédula</button>` : ''}
      ${a.ingreso ? `<button class="texto" data-anular="${a.id}">Anular ingreso</button>` : `<button class="texto peligro" data-borrar="${a.id}">Eliminar</button>`}</td></tr>`).join('');
  $('#sin-filas').hidden = ver.length > 0;
  $('#sin-filas').textContent = asistentes.length ? 'Nadie coincide con la búsqueda.' : 'Todavía no hay inscritos. Comparte el enlace, agrega personas o importa una lista.';
}

$('#evento').onchange = () => cargar().catch(fallo);
$('#buscar').oninput = $('#filtro').onchange = pintarFilas;
$('#salir').onclick = async () => { await api('POST', '/api/logout').catch(() => {}); location.href = '/entrar'; };
$('#copiar').onclick = async () => {
  try { await navigator.clipboard.writeText($('#enlace').href); $('#copiar').textContent = 'Enlace copiado'; setTimeout(() => { $('#copiar').textContent = 'Copiar enlace'; }, 2000); }
  catch { fallo(new Error('El navegador no permitió copiar. Selecciona el enlace y cópialo a mano.')); }
};
$('#abrir-cerrar').onclick = () => api('PUT', '/api/eventos/' + actual.id, { abierto: !actual.abierto }).then(cargar).catch(fallo);

$('#filas').onclick = async ev => {
  const { anular, borrar, cedula } = ev.target.dataset, a = asistentes.find(x => x.id === Number(anular || borrar || cedula));
  if (!a) return;
  const ruta = `/api/eventos/${actual.id}/asistentes/${a.id}`;
  if (cedula) return verCedula(a, ruta);
  try {
    if (anular && confirm(`¿Anular el ingreso de ${a.nombre}? Su código podrá usarse otra vez.`)) await api('POST', ruta + '/anular-ingreso', {});
    else if (borrar && confirm(`¿Eliminar a ${a.nombre}? Su credencial dejará de funcionar.`)) await api('DELETE', ruta);
    else return;
    await cargar();
  } catch (e) { fallo(e); }
};

function verCedula(a, ruta) {
  const d = $('#d-cedula');
  d.querySelector('h2').textContent = 'Cédula de ' + a.nombre; d.querySelector('.error').textContent = '';
  d.querySelector('.fotos').innerHTML = ['frente', 'dorso'].map(l => `<img src="${ruta}/cedula/${l}" alt="${l === 'frente' ? 'Frente' : 'Parte de atrás'} de la cédula">`).join('');
  $('#borrar-cedula').onclick = async () => {
    if (!confirm(`¿Borrar las fotos de la cédula de ${a.nombre}? No se pueden recuperar.`)) return;
    try { await api('DELETE', ruta + '/cedula'); d.close(); await cargar(); } catch (e) { d.querySelector('.error').textContent = e.message; }
  };
  d.showModal();
}
$('#d-cedula').onclose = () => { $('#d-cedula .fotos').innerHTML = ''; };

// ---------- Ventanas ----------
const NOMBRE_ESTADO = { obligatorio: 'Obligatorio', opcional: 'Opcional', oculto: 'Oculto' };
$('#estados').innerHTML = Object.entries(CAMPOS).map(([k, t]) => `<label><span>${t}</span><select name="campo_${k}">${ESTADOS.map(v => `<option value="${v}">${NOMBRE_ESTADO[v]}</option>`).join('')}</select></label>`).join('');
let editando = null;
function abrirEvento(e) {
  editando = e;
  const d = $('#d-evento'), f = d.querySelector('form');
  f.reset(); f.querySelector('.error').textContent = '';
  d.querySelector('h2').textContent = e ? 'Editar evento' : 'Crear evento';
  if (e) for (const k of ['nombre', 'fecha', 'lugar', 'aforo']) f.elements[k].value = e[k] ?? '';
  const elegibles = !e || e.campos_propios;
  $('#elegir-campos').hidden = !elegibles; $('#campos-anteriores').hidden = elegibles;
  for (const k in CAMPOS) f.elements['campo_' + k].value = (elegibles && e ? e.campos : CAMPOS_INICIALES)[k];
  d.showModal(); d.scrollTop = 0;
}
$('#nuevo-evento').onclick = () => abrirEvento(null);
$('#editar').onclick = () => abrirEvento(actual);
alEnviar($('#d-evento form'), async d => {
  d.campos = Object.fromEntries(Object.keys(CAMPOS).map(k => [k, d['campo_' + k]]));
  const e = editando ? await api('PUT', '/api/eventos/' + editando.id, d) : await api('POST', '/api/eventos', d);
  $('#d-evento').close(); await cargarEventos(e.id);
});

$('#agregar').onclick = () => { $('#d-persona form').reset(); ponerCampos($('#d-persona form'), actual.campos_agregar); $('#d-persona .error').textContent = ''; $('#d-persona').showModal(); };
alEnviar($('#d-persona form'), async d => {
  await api('POST', `/api/eventos/${actual.id}/asistentes`, d);
  $('#d-persona').close(); await cargar();
});

$('#campos').innerHTML = camposPersona();
cuidarRut($('#d-persona [name=documento]'));
completarPorRut($('#d-persona form'), $('#completado'), rut => asistentes.some(a => a.documento === rut));

$('#importar').onclick = () => { $('#d-importar form').reset(); $('#d-importar .error').textContent = ''; $('#importado').innerHTML = ''; $('#d-importar').showModal(); };
// Se reconoce por su contenido, no por el nombre del archivo.
async function leerArchivo(archivo) {
  if (archivo.size > 2e6) throw new Error('El archivo es demasiado grande (máximo 2 MB). Divide la lista en partes.');
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('Ese archivo es de un Excel antiguo (.xls) o tiene contraseña. Guárdalo como .xlsx sin contraseña.');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) { // .xlsx
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { xlsx: btoa(s) };
  }
  // Excel suele guardar "CSV" en Windows-1252; si no es UTF-8 válido, se lee así.
  try { return { csv: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }; } catch { return { csv: new TextDecoder('windows-1252').decode(bytes) }; }
}
alEnviar($('#d-importar form'), async d => {
  $('#importado').innerHTML = '';
  const r = await api('POST', `/api/eventos/${actual.id}/importar`, await leerArchivo(d.archivo));
  $('#importado').innerHTML = `<p><strong>${r.agregados} agregados</strong>, ${r.repetidos} ya estaban inscritos, ${r.errores.length} con error.</p>
    ${r.errores.length ? `<ul class="errores">${r.errores.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  await cargar();
});
// ---------- Equipo ----------
let cuentas = [], cuenta = null;
async function cargarCuentas() {
  cuentas = await api('GET', '/api/usuarios');
  $('#cuentas').innerHTML = cuentas.map(c => `<li><div>${esc(c.nombre)}<br><span class="suave">${esc(c.correo)}${c.rol === 'admin' ? (c.principal ? ' · cuenta principal' : ' · administración') : ''}</span></div>
    <div><button class="texto" data-nombre="${c.id}">Cambiar nombre</button>${c.principal ? '' : `<button class="texto" data-clave="${c.id}">Cambiar contraseña</button><button class="texto peligro" data-quitar="${c.id}">Eliminar</button>`}</div></li>`).join('');
}
const errorEquipo = e => { $('#d-equipo .error').textContent = e?.message || ''; };
$('#equipo').onclick = () => { $('#d-equipo form').reset(); errorEquipo(); $('#d-equipo').showModal(); cargarCuentas().catch(errorEquipo); };
alEnviar($('#d-equipo form'), async d => { await api('POST', '/api/usuarios', d); $('#d-equipo form').reset(); await cargarCuentas(); });
$('#cuentas').onclick = async ev => {
  const { nombre, clave, quitar } = ev.target.dataset, c = cuentas.find(x => x.id === Number(nombre || clave || quitar));
  if (!c) return;
  if (nombre) {
    const nuevo = prompt('Nombre de usuario que verá al ingresar:', c.nombre);
    if (nuevo === null) return;
    try { await api('PUT', `/api/usuarios/${c.id}/nombre`, { nombre: nuevo }); await cargarCuentas(); errorEquipo(); } catch (e) { errorEquipo(e); }
  } else if (clave) {
    cuenta = c; $('#d-clave form').reset(); $('#d-clave .error').textContent = '';
    $('#d-clave h2').textContent = 'Contraseña de ' + c.nombre; $('#d-clave').showModal();
  } else if (confirm(`¿Eliminar la cuenta de ${c.nombre}? No podrá volver a ingresar.`)) {
    try { await api('DELETE', '/api/usuarios/' + c.id); await cargarCuentas(); errorEquipo(); } catch (e) { errorEquipo(e); }
  }
};
alEnviar($('#d-clave form'), async d => { await api('PUT', `/api/usuarios/${cuenta.id}/clave`, d); $('#d-clave').close(); });

document.querySelectorAll('[data-cerrar]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });

api('GET', '/api/yo').then(({ rol }) => {
  if (rol === 'equipo') { location.href = '/acreditar'; return; }
  return cargarEventos();
}).catch(fallo);
// Mantiene el conteo al día mientras las puertas registran ingresos.
setInterval(() => { if (actual && !document.hidden && !document.querySelector('dialog[open]')) cargar().catch(fallo); }, 10000);
