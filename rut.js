// RUT chileno: se guarda sin puntos ni guion ("123456785") y se valida con módulo 11.
const normRut = v => String(v ?? '').toUpperCase().replace(/[^0-9K]/g, '').replace(/^0+/, '');

function rutValido(rut) {
  if (!/^\d{6,8}[0-9K]$/.test(rut)) return false;
  let suma = 0, factor = 2;
  for (let i = rut.length - 2; i >= 0; i--) { suma += rut[i] * factor; factor = factor === 7 ? 2 : factor + 1; }
  const dv = 11 - (suma % 11);
  return rut.at(-1) === (dv === 11 ? '0' : dv === 10 ? 'K' : String(dv));
}

// 123456785 -> 12.345.678-5. Lo que no sea un RUT se muestra tal cual.
const verRut = r => rutValido(r) ? r.slice(0, -1).replace(/\B(?=(\d{3})+$)/g, '.') + '-' + r.at(-1) : r;

// El QR de la cédula chilena es un enlace del Registro Civil que incluye RUN=12345678-5.
function rutDeCedula(textoQR) {
  const m = String(textoQR).match(/[?&]RUN=([\d.]+-?[\dK])/i), r = m && normRut(m[1]);
  return r && rutValido(r) ? r : null;
}

// Este archivo también se usa en el navegador (/lib/rut.js).
if (typeof module !== 'undefined') module.exports = { normRut, rutValido, verRut, rutDeCedula };
