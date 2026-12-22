const p = new URLSearchParams(location.search);
api('GET', `/api/eventos/${encodeURIComponent(p.get('evento'))}/asistentes`).then(({ evento, asistentes }) => {
  $('#cuantas').textContent = `${asistentes.length} credenciales · ${evento.nombre}`;
  ponerCredenciales($('.hoja'), asistentes, evento);
}).catch(e => { $('#cuantas').textContent = e.message; });
$('#imprimir').onclick = () => print();
