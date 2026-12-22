alEnviar($('form'), async d => {
  const { rol } = await api('POST', '/api/login', d);
  const ir = new URLSearchParams(location.search).get('ir') || '';
  // Solo rutas propias conocidas: nunca redirigir a otro sitio.
  const propia = /^\/(admin|acreditar|imprimir|cartel)(\?|$)/.test(ir);
  location.href = rol === 'equipo' ? (ir.startsWith('/acreditar') && propia ? ir : '/acreditar') : (propia ? ir : '/admin');
});
