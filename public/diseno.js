const id = new URLSearchParams(location.search).get('evento'), form = $('#f-diseno');
let evento, base, tipos, logo, subido = null, sucio = false;

function leerDiseno() {
  const f = form.elements;
  return {
    logo, titulo: f.titulo.value, subtitulo: f.subtitulo.value, iglesia: f.iglesia.checked,
    color_fondo: f.color_fondo.value, color_linea: f.color_linea.value, color_nombre: f.color_nombre.value,
    tipos: Object.fromEntries(tipos.map(t => [t, { nombre: f['nombre_' + t].value, color: f['color_' + t].value }])),
  };
}
function llenar(d) {
  const f = form.elements;
  logo = d.logo; subido = null;
  for (const k of ['titulo', 'subtitulo', 'color_fondo', 'color_linea', 'color_nombre']) f[k].value = d[k];
  f.iglesia.checked = d.iglesia;
  for (const t of tipos) { f['nombre_' + t].value = d.tipos[t].nombre; f['color_' + t].value = d.tipos[t].color; }
  previa();
}
function previa() {
  const d = leerDiseno();
  ponerCredenciales($('#previa'), [{ nombre: 'María José Muñoz Peña', iglesia: 'Iglesia Frutillar', tipo: $('#ver-tipo').value, codigo: 'EJEMPLQ234' }],
    { ...evento, diseno: { ...d, logo_url: subido } });
  document.querySelectorAll('[data-logo]').forEach(b => b.setAttribute('aria-pressed', !subido && b.dataset.logo === logo));
  $('#aviso-color').hidden = contraste(d.color_nombre) >= 3;
}
const cambio = () => { sucio = true; $('#guardado').hidden = true; previa(); };
form.addEventListener('input', e => { if (e.target.type !== 'file' && e.target.id !== 'todos') cambio(); });
// Al editar un tipo, la vista previa muestra ese tipo.
form.addEventListener('focusin', e => { const t = e.target.name?.split('_')[1]; if (tipos?.includes(t)) { $('#ver-tipo').value = t; previa(); } });
$('#ver-tipo').onchange = previa;
$('#todos').onchange = e => { $('#aviso-todos').hidden = !e.target.checked; };
document.querySelectorAll('[data-logo]').forEach(b => { b.onclick = () => { logo = b.dataset.logo; subido = null; cambio(); }; });
$('#original').onclick = () => { llenar(base); sucio = true; $('#guardado').hidden = true; };

$('#archivo-logo').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const error = form.querySelector('.error'); error.textContent = '';
  try {
    const i = await createImageBitmap(f), c = document.createElement('canvas');
    let k = Math.min(1, 700 / Math.max(i.width, i.height));
    do {
      c.width = Math.max(1, Math.round(i.width * k)); c.height = Math.max(1, Math.round(i.height * k));
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      subido = c.toDataURL('image/png'); k *= .8;
    } while (subido.length > 1.2e6);
    cambio();
  } catch { error.textContent = 'No se pudo abrir esa imagen. Usa un archivo PNG, JPG o WebP.'; }
};

alEnviar(form, async () => {
  $('#guardado').hidden = true;
  const r = await api('PUT', `/api/eventos/${evento.id}/diseno`, { diseno: leerDiseno(), logo: subido, todos: $('#todos').checked });
  llenar(r.diseno); sucio = false;
  $('#todos').checked = false; $('#aviso-todos').hidden = true; $('#guardado').hidden = false;
});
addEventListener('beforeunload', e => { if (sucio) e.preventDefault(); });

api('GET', `/api/eventos/${encodeURIComponent(id)}/diseno`).then(d => {
  ({ evento, base, tipos } = d);
  $('#detalle').textContent = evento.nombre;
  form.elements.titulo.placeholder = evento.nombre;
  $('#tipos').innerHTML = tipos.map(t => `<div><input type="color" name="color_${t}" aria-label="Color de ${t}"><input name="nombre_${t}" maxlength="24" autocomplete="off" aria-label="Nombre de ${t}" placeholder="${t}"></div>`).join('');
  $('#ver-tipo').innerHTML = tipos.map(t => `<option>${t}</option>`).join('');
  $('#disenar').hidden = false;
  llenar(d.diseno);
}).catch(e => { $('#error').textContent = e.message; });
