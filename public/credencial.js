api('GET', '/api/publico/credencial/' + location.pathname.split('/')[2]).then(a => {
  $('#detalle').textContent = [fechaEvento(a.evento.fecha), a.evento.lugar].filter(Boolean).join(' · ');
  ponerCredenciales($('#credencial'), [a], a.evento);
  $('#ayuda').hidden = false;
}).catch(e => { $('#titulo').textContent = 'Credencial no disponible'; $('#detalle').textContent = e.message; });
$('#imprimir').onclick = () => print();
