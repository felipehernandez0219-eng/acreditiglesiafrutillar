const slug = location.pathname.split('/')[2];
$('#campos').innerHTML = camposPersona({ correoObligatorio: true });
cuidarRut($('[name=documento]'));
const avisar = t => { $('#aviso').textContent = t; $('#aviso').hidden = false; };
api('GET', '/api/publico/eventos/' + slug).then(e => {
  document.title = 'Inscripción · ' + e.nombre;
  $('#titulo').textContent = e.nombre;
  $('#detalle').textContent = [fechaEvento(e.fecha), e.lugar].filter(Boolean).join(' · ');
  if (!e.abierto) avisar('La inscripción está cerrada.');
  else if (e.lleno) avisar('El evento completó su aforo.');
  else $('form').hidden = false;
}).catch(e => { $('#titulo').textContent = 'No pudimos abrir la inscripción'; avisar(e.message); });
alEnviar($('form'), async d => {
  const { codigo } = await api('POST', `/api/publico/eventos/${slug}/inscripcion`, d);
  location.href = '/c/' + codigo;
});
