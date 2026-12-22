// Lee una cédula chilena desde sus fotos, en este mismo equipo: nada se envía a internet.
// El dorso trae tres líneas pensadas para máquinas con RUN, apellidos y nombres sin tildes;
// el frente sirve para recuperar tildes y Ñ, y como respaldo del RUN.
const path = require('node:path');
const { createWorker } = require('tesseract.js');
const { normRut, rutValido } = require('./rut');

const plano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const A_NUMERO = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8' };
const PARTICULAS = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'SAN', 'SANTA', 'VAN', 'VON', 'DA', 'DI', 'DOS']);

function runDeLinea(linea) {
  // nacimiento+control, sexo, vencimiento+control, nacionalidad, RUN
  const m = linea.match(/[\dOQDILZSGB]{6,7}[MFX<][\dOQDILZSGB]{6,7}[A-Z0-9<]{3}(.{8,13})/);
  if (!m) return null;
  for (const n of [8, 7]) for (const sep of [1, 0]) {
    const numero = m[1].slice(0, n).replace(/[A-Z]/g, c => A_NUMERO[c] ?? c), dv = m[1][n + sep];
    if (!/^\d+$/.test(numero) || (sep && /\d/.test(m[1][n]))) continue;
    for (const d of [dv, A_NUMERO[dv]]) if (d && rutValido(normRut(numero + d))) return normRut(numero + d);
  }
  return null;
}

// El lector suele confundir el relleno "<" con K, L o C.
function nombresDeLinea(linea) {
  const s = linea.replace(/[<KLC]{4,}$/, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B')
    .replace(/<[KLC](?=<)/g, '<<').replace(/<[KLC]{2,}(?=<|$)/g, '<<');
  const corte = s.search(/<{2,}/);
  if (corte < 2) return null;
  const partes = t => t.split('<').filter(Boolean);
  const apellidos = partes(s.slice(0, corte)), nombres = partes(s.slice(corte).replace(/^<+/, '').split('<<')[0]);
  if (!apellidos.length || !nombres.length || [...apellidos, ...nombres].some(p => !/^[A-Z]+$/.test(p))) return null;
  let n = 1;
  while (n < apellidos.length && PARTICULAS.has(apellidos[n - 1])) n++;
  // La línea tiene 30 lugares: sin relleno al final, el último nombre puede venir cortado.
  return { primer: apellidos.slice(0, n), segundo: apellidos.slice(n), nombres, cortado: !s.endsWith('<') };
}

// ¿Es "leido" (de la línea de atrás) lo mismo que estas palabras, salvo separadores confundidos con K, L o C?
function coincide(leido, palabras, cortado = false) {
  let i = 0;
  for (const p of palabras) {
    while (i < leido.length && !leido.startsWith(p, i) && /[<KLC]/.test(leido[i]) && !(cortado && p.startsWith(leido.slice(i)))) i++;
    const resto = leido.slice(i);
    if (resto.startsWith(p)) i += p.length;
    else return cortado && i > 0 && p.startsWith(resto);
  }
  return /^[<KLC]*$/.test(leido.slice(i));
}

const titulo = palabras => palabras.map((p, i) => i && PARTICULAS.has(p) && !['SAN', 'SANTA'].includes(p) ? p.toLowerCase() : p[0] + p.slice(1).toLowerCase()).join(' ');

function interpretar(textoDorso, textoFrente) {
  const lineas = plano(textoDorso).split('\n').map(l => l.replace(/«/g, '<<').replace(/[^A-Z0-9<]/g, ''));
  let run = null, n = null;
  for (const l of lineas) {
    run ||= runDeLinea(l);
    if (l.length >= 20 && !/\d{4}/.test(l)) n ||= nombresDeLinea(l);
  }
  // El número de documento también tiene puntos: solo vale lo que cumple el dígito verificador.
  const runes = (plano(textoFrente).match(/\d{1,2}[.,\s]?\d{3}[.,\s]?\d{3}\s?-\s?[\dK]/g) || []).map(normRut).filter(rutValido);
  const runFrente = runes[0] || null;

  // Cambia cada palabra por la del frente si solo difiere en tildes o en un relleno mal leído.
  const vistas = new Map((textoFrente.normalize('NFC').toUpperCase().match(/\p{L}{2,}/gu) || []).map(p => [plano(p), p]));
  const mejorar = p => vistas.get(p) || vistas.get(p.replace(/^[KLC]/, '')) || vistas.get(p.replace(/[KLC]+$/, '')) || p;
  const poner = palabras => titulo((palabras || []).map(mejorar));

  // Lo impreso en el frente manda cuando coincide con la línea de atrás: corrige separadores mal leídos,
  // completa nombres cortados y muestra dónde termina cada apellido.
  if (n) {
    const frente = plano(textoFrente).split('\n').map(l => l.replace(/[^A-Z ]/g, ' ').trim().split(/ +/)).filter(l => l[0]);
    n.nombres = frente.find(l => coincide(n.nombres.join('<'), l, n.cortado)) || n.nombres;
    const ambos = [...n.primer, ...n.segundo].join('<');
    const k = frente.findIndex((l, x) => frente[x + 1] && coincide(ambos, [...l, ...frente[x + 1]]));
    if (k >= 0) { n.primer = frente[k]; n.segundo = frente[k + 1]; }
  }

  return {
    documento: run || runFrente || '',
    nombres: poner(n?.nombres), primer_apellido: poner(n?.primer), segundo_apellido: poner(n?.segundo),
    distintas: !!(run && runFrente && run !== runFrente),
  };
}

// ---------- Lector de texto ----------
const lectores = {};
function lector(idioma) {
  return lectores[idioma] ||= (async () => {
    const langPath = path.join(path.dirname(require.resolve(`@tesseract.js-data/${idioma}/package.json`)), '4.0.0_best_int');
    // Sin errorHandler, una foto dañada detendría toda la plataforma.
    const w = await createWorker(idioma, 1, { langPath, cacheMethod: 'none', errorHandler: () => {} });
    await w.setParameters({ tessedit_pageseg_mode: '11', user_defined_dpi: '300' });
    return w;
  })();
}
async function soltar(idioma) {
  const w = lectores[idioma]; delete lectores[idioma];
  await (await w?.catch(() => null))?.terminate();
}
async function textoDe(idioma, foto) {
  let reloj;
  try {
    const limite = new Promise((_, no) => { reloj = setTimeout(() => no(new Error('La lectura tardó demasiado.')), 25000); });
    const lectura = lector(idioma).then(w => w.recognize(foto));
    lectura.catch(() => {});
    return (await Promise.race([lectura, limite])).data.text;
  } catch (e) {
    console.error('No se pudo leer una foto de cédula:', e?.message || e);
    soltar(idioma).catch(() => {});
    return '';
  } finally { clearTimeout(reloj); }
}

let turno = Promise.resolve();
// De a una cédula por vez, para no agotar la memoria con varias mesas a la vez.
function leerCedula(frente, dorso) {
  const r = turno.then(async () => {
    const [d, f] = await Promise.all([textoDe('eng', dorso), textoDe('spa', frente)]);
    return interpretar(d, f);
  });
  turno = r.catch(() => {});
  return r;
}
const cerrarLector = () => Promise.all(Object.keys(lectores).map(soltar));

module.exports = { leerCedula, interpretar, cerrarLector };
