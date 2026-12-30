// Utilidades compartidas por todas las páginas.
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function api(metodo, ruta, cuerpo) {
  let r;
  try {
    r = await fetch(ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo) });
  } catch { throw new Error('Sin conexión con el servidor. Revisa la red e inténtalo de nuevo.'); }
  const datos = await r.json().catch(() => ({}));
  if (r.status === 401 && location.pathname !== '/entrar') location.href = '/entrar?ir=' + encodeURIComponent(location.pathname + location.search);
  if (!r.ok) throw new Error(datos.error || 'Algo falló. Inténtalo de nuevo.');
  return datos;
}

const fechaEvento = f => new Date(f).toLocaleString('es', { dateStyle: 'full', timeStyle: 'short' });
const hora = iso => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Contraste de un color sobre blanco (de 1 a 21).
function contraste(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return 1.05 / (.2126 * r + .7152 * g + .0722 * b + .05);
}
// Letra blanca o negra, la que mejor se lea sobre ese color.
const letraSobre = hex => contraste(hex) >= 4.5 ? '#ffffff' : '#111111';

function credencialHTML(a, evento) {
  const d = evento.diseno, tipo = d.tipos[a.tipo]?.nombre || a.tipo;
  const logo = d.logo_url || (d.logo === 'original' ? '/marca/emblema.webp' : d.logo === 'ninguno' ? '' : '/api/publico/logo/' + d.logo);
  return `<article class="credencial" data-tipo="${esc(a.tipo)}">
    <header><div class="ranura"></div>${logo ? `<img src="${esc(logo)}" alt="">` : ''}<h2>${esc(d.titulo || evento.nombre)}</h2>${d.subtitulo ? `<p>${esc(d.subtitulo)}</p>` : ''}</header>
    <div class="cuerpo">
      <p class="nombre">${esc(a.nombre)}</p>
      ${d.iglesia ? `<p class="suave">${esc(a.iglesia)}</p>` : ''}
      <img src="/api/publico/qr/${esc(a.codigo)}" alt="Código QR ${esc(a.codigo)}">
      <p class="mono">${esc(a.codigo)}</p>
    </div>
    <footer>${esc(tipo)}</footer>
  </article>`;
}
// Los colores se aplican aparte porque la política de seguridad no permite estilos dentro del HTML.
function ponerCredenciales(donde, lista, evento) {
  const d = evento.diseno;
  donde.innerHTML = lista.map(a => credencialHTML(a, evento)).join('');
  donde.querySelectorAll('.credencial').forEach(c => {
    const pie = d.tipos[c.dataset.tipo]?.color || d.color_fondo;
    const v = { fondo: d.color_fondo, letra: letraSobre(d.color_fondo), linea: d.color_linea, nombre: d.color_nombre, pie, 'letra-pie': letraSobre(pie) };
    for (const k in v) c.style.setProperty('--c-' + k, v[k]);
  });
}

const REGIONES = ['Arica y Parinacota', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso', 'Metropolitana de Santiago',
  "Libertador General Bernardo O'Higgins", 'Maule', 'Ñuble', 'Biobío', 'La Araucanía', 'Los Ríos', 'Los Lagos',
  'Aysén del General Carlos Ibáñez del Campo', 'Magallanes y de la Antártica Chilena'];

const TEMPLOS_ANEXOS = ['Templo Anexo Pastor Fidel Carrillo', 'Templo Anexo Pastor Marcelo Carrillo', 'Templo Anexo Paraguay',
  'Templo Anexo Colonia La radio', 'Templo Anexo los Canelos', 'Templo Anexo Pedernal'];

// Los mismos campos en la inscripción pública, el registro manual y administración.
// Están todos en la página; ponerCampos muestra solo los que pide el evento.
const camposPersona = () => {
  const opciones = (vacio, lista) => `<option value="">${vacio}</option>${lista.map(o => `<option>${esc(o)}</option>`).join('')}`;
  const control = {
    region: `<select name="region">${opciones('Selecciona una región', REGIONES)}</select>`,
    templo_anexo: `<select name="templo">${opciones('Selecciona el templo', [TEMPLO_MATRIZ, 'Templo Anexo'])}</select>`,
    movilizacion: `<select name="movilizacion">${opciones('Selecciona Sí o No', ['Sí', 'No'])}</select>`,
    email: '<input type="email" name="email" maxlength="120" autocomplete="off">',
    telefono: '<span class="telefono"><span>+56 9</span><input type="tel" inputmode="numeric" name="telefono" autocomplete="off" placeholder="1234 5678"></span>',
  };
  const campo = k => `<label>${CAMPOS[k]} <small>opcional</small> ${control[k] || `<input name="${k}" maxlength="${['comuna', 'cargo'].includes(k) ? 60 : 120}" autocomplete="off">`}</label>`;
  // Campos que aparecen según la respuesta del anterior.
  const siguiente = {
    templo_anexo: `<label>¿Cuál templo anexo? <select name="templo_anexo" required>${opciones('Selecciona un templo anexo', TEMPLOS_ANEXOS)}</select></label>`,
    movilizacion: '<label>Observación <small>opcional</small> <input name="observacion" maxlength="300" autocomplete="off"></label>',
  };
  return `
  <label>RUT <input name="documento" maxlength="20" placeholder="12.345.678-5" autocomplete="off" required></label>
  <label>Nombres <input name="nombres" maxlength="120" autocomplete="off" required></label>
  <label>Primer apellido <input name="primer_apellido" maxlength="120" autocomplete="off" required></label>
  ${Object.keys(CAMPOS).map(k => campo(k) + (siguiente[k] || '')).join('')}`;
};

// Un campo oculto queda desactivado: no se valida ni se envía.
function mostrarCampo(input, visible) { input.closest('label').hidden = input.disabled = !visible; }
function ponerCampos(form, campos) {
  for (const k in CAMPOS) {
    const c = form.elements[k === 'templo_anexo' ? 'templo' : k];
    mostrarCampo(c, campos[k] !== 'oculto');
    c.required = campos[k] === 'obligatorio';
    c.closest('label').querySelector('small').hidden = c.required;
  }
  verSiguientes(form);
}
// «Observación» aparece al responder que no hay movilización propia; la lista de anexos, al elegir Templo Anexo.
function verSiguientes(form) {
  const { movilizacion: m, observacion, templo, templo_anexo } = form.elements;
  mostrarCampo(templo_anexo, !templo.disabled && templo.value === 'Templo Anexo');
  mostrarCampo(observacion, !m.disabled && m.value === 'No');
}
document.addEventListener('change', e => { if (['movilizacion', 'templo'].includes(e.target.name)) verSiguientes(e.target.form); });
// Al limpiar el formulario; se espera porque el aviso llega antes de que se borren los valores.
document.addEventListener('reset', e => { if (e.target.elements.observacion) setTimeout(() => verSiguientes(e.target)); });

// El +56 9 ya está puesto: se escriben 8 números. Si alguien pega el número completo, se quita lo repetido.
document.addEventListener('input', e => {
  const c = e.target;
  if (c.name !== 'telefono') return;
  let n = c.value.replace(/\D/g, '');
  if (n.length > 8) n = n.replace(/^(56)?9/, '').slice(0, 8);
  const v = n.length > 4 ? n.slice(0, 4) + ' ' + n.slice(4) : n;
  if (c.value !== v) c.value = v;
  c.setCustomValidity(!n || n.length === 8 ? '' : 'Escribe los 8 números que van después de +56 9.');
});

// Da formato al RUT al salir del campo y avisa si el dígito verificador no calza.
function cuidarRut(input) {
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('change', () => {
    const r = normRut(input.value), bien = rutValido(r);
    if (bien) input.value = verRut(r);
    input.setCustomValidity(bien || !r ? '' : 'El RUT no es válido. Revisa el número y el dígito verificador.');
    if (!bien && r) input.reportValidity();
  });
}

// Al escribir un RUT conocido, completa los campos vacíos con los datos de eventos o listas anteriores.
// Devuelve la función que busca, para usarla cuando el RUT no se escribe a mano.
function completarPorRut(form, nota, yaInscrito) {
  const f = form.elements, plano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  let puestos = {}, ultimo = '', turno = 0, reloj;
  async function buscar() {
    const rut = normRut(f.documento.value);
    if (rut === ultimo) return;
    const mio = ++turno; ultimo = rut; nota.hidden = true;
    // Al cambiar de RUT se quita lo que se completó solo; lo escrito a mano se respeta.
    for (const k in puestos) if (f[k].value === puestos[k]) f[k].value = '';
    puestos = {}; verSiguientes(form);
    if (!rutValido(rut) || yaInscrito(rut)) return;
    const { persona } = await api('POST', '/api/personas/buscar', { documento: rut }).catch(() => ({}));
    if (mio !== turno || !persona) return;
    const { templo_anexo: suTemplo, ...resto } = persona;
    if (suTemplo && !f.templo.disabled && !f.templo.value) {
      const anexo = TEMPLOS_ANEXOS.find(t => plano(t) === plano(suTemplo));
      if (anexo) { f.templo.value = puestos.templo = 'Templo Anexo'; f.templo_anexo.value = puestos.templo_anexo = anexo; }
      else if (plano(suTemplo) === plano(TEMPLO_MATRIZ)) f.templo.value = puestos.templo = TEMPLO_MATRIZ;
      verSiguientes(form);
    }
    for (const [k, v] of Object.entries(resto)) {
      if (!v || !f[k] || f[k].disabled || f[k].value) continue;
      if (k === 'telefono') f[k].value = v.match(/^\+56 9 (\d{4} \d{4})$/)?.[1] || '';
      else if (k === 'region') f[k].value = REGIONES.find(r => plano(r) === plano(v).replace(/^region (de(l)? )?/, '')) || '';
      else f[k].value = v;
      if (f[k].value) puestos[k] = f[k].value;
    }
    if (!Object.keys(puestos).length) return;
    nota.textContent = 'Datos completados con un registro anterior. Revísalos antes de registrar.';
    nota.hidden = false;
  }
  f.documento.addEventListener('input', () => { clearTimeout(reloj); reloj = setTimeout(buscar, 250); });
  form.addEventListener('reset', () => { clearTimeout(reloj); turno++; ultimo = ''; puestos = {}; nota.hidden = true; });
  return buscar;
}

// Envía un formulario mostrando el error junto al botón y evitando dobles envíos.
function alEnviar(form, accion) {
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const boton = form.querySelector('[type=submit]'), error = form.querySelector('.error');
    boton.disabled = true; error.textContent = '';
    try { await accion(Object.fromEntries(new FormData(form))); }
    catch (e) { error.textContent = e.message; }
    finally { boton.disabled = false; }
  });
}
