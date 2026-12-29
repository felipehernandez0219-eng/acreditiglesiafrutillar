// Lectura y escritura de archivos de Microsoft Excel (.xlsx).
const ExcelJS = require('exceljs');

// columnas: [{ titulo, ancho, fecha }]. Cada dato va como texto: Excel nunca lo ejecuta como fórmula.
async function escribirExcel(nombreHoja, columnas, filas) {
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet(nombreHoja, { views: [{ state: 'frozen', ySplit: 1 }] });
  hoja.columns = columnas.map((c, i) => {
    // Ancho según el contenido, sin columnas angostas ni desmedidas.
    const largo = Math.max(c.titulo.length + 4, ...filas.map(f => (c.fecha ? 16 : String(f[i] ?? '').length) + 2));
    return { header: c.titulo, width: Math.min(largo, 45), style: c.fecha ? { numFmt: 'dd-mm-yyyy hh:mm', alignment: { horizontal: 'left' } } : { numFmt: '@' } };
  });
  hoja.addRows(filas);
  const titulos = hoja.getRow(1);
  titulos.height = 24;
  titulos.eachCell(c => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D3470' } };
    c.border = { bottom: { style: 'medium', color: { argb: 'FFCCA200' } } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: filas.length + 1, column: columnas.length } };
  return Buffer.from(await libro.xlsx.writeBuffer());
}

function valor(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v !== 'object') return String(v);
  if (v.richText) return v.richText.map(t => t.text).join('');
  if ('hyperlink' in v) return valor(v.text); // Excel convierte los correos en enlaces
  return valor(v.result);                     // fórmula: vale su resultado
}

// Devuelve las filas de la primera hoja como texto, igual que leerCSV.
async function leerExcel(datos) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(datos);
  const filas = [];
  libro.worksheets[0]?.eachRow(fila => {
    const f = [];
    fila.eachCell({ includeEmpty: true }, (c, n) => { f[n - 1] = valor(c.value); });
    if (f.some(v => v.trim())) filas.push(f);
  });
  return filas;
}

module.exports = { escribirExcel, leerExcel };
