// Diseño de la credencial: cada evento usa el suyo o, si no tiene, el general.
const crypto = require('node:crypto');
const { TIPOS } = require('./db');

const ORIGINAL = {
  logo: 'original', titulo: '', subtitulo: '', iglesia: true, // título vacío = nombre del evento
  color_fondo: '#1d3470', color_linea: '#cca200', color_nombre: '#17233f',
  tipos: {
    General: { nombre: 'General', color: '#28458f' }, VIP: { nombre: 'VIP', color: '#7d6200' }, Prensa: { nombre: 'Prensa', color: '#b3451b' },
    Ponente: { nombre: 'Ponente', color: '#6a3f95' }, Staff: { nombre: 'Staff', color: '#0d7544' },
  },
};
const texto = (v, max) => (typeof v === 'string' ? v : '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
const color = (v, otro) => /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : otro;

// Deja solo lo conocido; lo que falte o no valga toma el valor original.
function limpiar(d) {
  const r = {
    logo: d?.logo === 'ninguno' || /^[0-9a-f]{32}$/.test(d?.logo) ? d.logo : 'original',
    titulo: texto(d?.titulo, 60), subtitulo: texto(d?.subtitulo, 60), iglesia: d?.iglesia !== false, tipos: {},
  };
  for (const k of ['color_fondo', 'color_linea', 'color_nombre']) r[k] = color(d?.[k], ORIGINAL[k]);
  for (const t of TIPOS) r.tipos[t] = { nombre: texto(d?.tipos?.[t]?.nombre, 24) || t, color: color(d?.tipos?.[t]?.color, ORIGINAL.tipos[t].color) };
  return r;
}

function disenos(db) {
  const general = () => db.prepare("SELECT valor FROM ajustes WHERE clave = 'diseno'").get()?.valor;
  const logo = db.prepare('SELECT datos FROM logos WHERE id = ?');
  return {
    de(evento) { const v = evento.diseno ?? general(); return limpiar(v ? JSON.parse(v) : ORIGINAL); },
    logo: id => logo.get(id)?.datos,
    // png: Buffer con un logo nuevo, o null para dejar el que indica el diseño.
    guardar(evento, d, png, todos) {
      const r = limpiar(d);
      db.exec('BEGIN');
      try {
        if (png) {
          r.logo = crypto.createHash('sha256').update(png).digest('hex').slice(0, 32);
          db.prepare('INSERT INTO logos (id, datos) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').run(r.logo, png);
        } else if (!['original', 'ninguno'].includes(r.logo) && !logo.get(r.logo)) r.logo = 'original';
        const v = JSON.stringify(r);
        if (todos) {
          db.prepare("INSERT INTO ajustes (clave, valor) VALUES ('diseno', ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor").run(v);
          db.exec('UPDATE eventos SET diseno = NULL');
        } else db.prepare('UPDATE eventos SET diseno = ? WHERE id = ?').run(v, evento.id);
        // Borra los logos que ya no usa ningún diseño.
        const enUso = new Set([general(), ...db.prepare('SELECT diseno FROM eventos').all().map(e => e.diseno)].filter(Boolean).map(x => JSON.parse(x).logo));
        for (const { id } of db.prepare('SELECT id FROM logos').all()) if (!enUso.has(id)) db.prepare('DELETE FROM logos WHERE id = ?').run(id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return r;
    },
  };
}

module.exports = { ORIGINAL, disenos };
