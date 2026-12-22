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

// Los mismos campos en la inscripción pública, el registro manual y administración.
const camposPersona = ({ correoObligatorio = false } = {}) => `
  <label>RUT <input name="documento" maxlength="20" placeholder="12.345.678-5" autocomplete="off" required></label>
  <label>Nombres <input name="nombres" maxlength="120" autocomplete="off" required></label>
  <label>Primer apellido <input name="primer_apellido" maxlength="120" autocomplete="off" required></label>
  <label>Segundo apellido <input name="segundo_apellido" maxlength="120" autocomplete="off"></label>
  <label>Iglesia <input name="iglesia" maxlength="120"></label>
  <label>Comuna <input name="comuna" maxlength="60"></label>
  <label>Región <select name="region"><option value="">Selecciona una región</option>${REGIONES.map(r => `<option>${esc(r)}</option>`).join('')}</select></label>
  <label>Correo <input type="email" name="email" maxlength="120" autocomplete="off" ${correoObligatorio ? 'required' : ''}></label>
  <label>Teléfono <span class="telefono"><span>+56 9</span><input type="tel" inputmode="numeric" name="telefono" autocomplete="off" placeholder="1234 5678"></span></label>`;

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
