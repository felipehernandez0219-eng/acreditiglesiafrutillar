const id = encodeURIComponent(new URLSearchParams(location.search).get('evento'));
api('GET', `/api/eventos/${id}/asistentes`).then(({ evento, enlace, soloRed }) => {
  $('#titulo').textContent = evento.nombre;
  $('#detalle').textContent = [fechaEvento(evento.fecha), evento.lugar].filter(Boolean).join(' · ');
  $('#qr').src = `/api/eventos/${id}/qr-inscripcion.svg`;
  $('#descargar').href = `/api/eventos/${id}/qr-inscripcion.png`;
  $('#enlace').textContent = enlace;
  $('.cartel').hidden = false;
  const avisos = [soloRed && 'Este código es de prueba: solo funciona en teléfonos conectados al mismo wifi que esta computadora. Imprime el definitivo cuando la plataforma esté publicada.',
    !evento.abierto && 'La inscripción de este evento está cerrada. Ábrela desde administración.'].filter(Boolean);
  $('#aviso-red').textContent = avisos.join(' '); $('#aviso-red').hidden = !avisos.length;
}).catch(e => { $('#error').textContent = e.message; });
$('#imprimir').onclick = () => print();
