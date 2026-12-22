// Lectura y escritura de CSV compatible con Excel en español (separador ; o ,).
function leerCSV(texto) {
  texto = texto.replace(/^\uFEFF/, '');
  const cabecera = texto.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].sort((a, b) => cabecera.split(b).length - cabecera.split(a).length)[0];
  const filas = [];
  let fila = [], campo = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"' && campo === '') comillas = true;
    else if (c === sep) { fila.push(campo); campo = ''; }
    else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
    else if (c !== '\r') campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter(f => f.some(v => v.trim()));
}

function escribirCSV(filas) {
  const celda = v => {
    v = String(v ?? '');
    // Evita que Excel ejecute como fórmula un dato escrito por un asistente.
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
    return /[";\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  return '\uFEFF' + filas.map(f => f.map(celda).join(';')).join('\r\n') + '\r\n';
}

module.exports = { leerCSV, escribirCSV };
