// Base de datos: un único archivo SQLite, sin servidor aparte.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');

const TIPOS = ['General', 'VIP', 'Prensa', 'Ponente', 'Staff'];

// Sin 0/O, 1/I/L: el código también se dicta y se teclea a mano.
const ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function nuevoCodigo(largo = 10) {
  let s = '';
  for (let i = 0; i < largo; i++) s += ALFABETO[crypto.randomInt(ALFABETO.length)];
  return s;
}

// Lleva las bases creadas con la primera versión al esquema actual, sin perder datos.
function actualizar(db) {
  const columnas = () => db.prepare('PRAGMA table_info(asistentes)').all().map(c => c.name);
  if (columnas().includes('empresa')) db.exec('ALTER TABLE asistentes RENAME COLUMN empresa TO iglesia');
  const hay = columnas();
  for (const c of ['nombres', 'primer_apellido', 'segundo_apellido', 'telefono', 'comuna', 'region', 'cargo', 'templo_anexo', 'grupo', 'movilizacion', 'observacion']) {
    if (!hay.includes(c)) db.exec(`ALTER TABLE asistentes ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`);
  }
  if (!hay.includes('origen')) db.exec("ALTER TABLE asistentes ADD COLUMN origen TEXT NOT NULL DEFAULT 'preinscrito'");
  db.exec("UPDATE asistentes SET nombres = nombre WHERE nombres = ''");
  const deEventos = db.prepare('PRAGMA table_info(eventos)').all().map(c => c.name);
  for (const c of ['diseno', 'campos']) if (!deEventos.includes(c)) db.exec(`ALTER TABLE eventos ADD COLUMN ${c} TEXT`);
}

function abrirDB(ruta) {
  const db = new DatabaseSync(ruta);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA secure_delete = ON;              -- una foto borrada no queda en el archivo

    CREATE TABLE IF NOT EXISTS eventos (
      id        INTEGER PRIMARY KEY,
      slug      TEXT NOT NULL UNIQUE,
      nombre    TEXT NOT NULL,
      lugar     TEXT NOT NULL DEFAULT '',
      fecha     TEXT NOT NULL,              -- hora local del evento: AAAA-MM-DDTHH:MM
      aforo     INTEGER,                    -- NULL = sin límite
      abierto   INTEGER NOT NULL DEFAULT 1, -- inscripción pública abierta
      diseno    TEXT,                       -- credencial (JSON); NULL = la general
      campos    TEXT                        -- campos del formulario (JSON); NULL = evento anterior a esta opción
    );

    CREATE TABLE IF NOT EXISTS asistentes (
      id          INTEGER PRIMARY KEY,
      evento_id   INTEGER NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
      codigo      TEXT NOT NULL UNIQUE,
      nombre      TEXT NOT NULL,            -- nombre completo, para mostrar
      nombres     TEXT NOT NULL DEFAULT '',
      primer_apellido  TEXT NOT NULL DEFAULT '',
      segundo_apellido TEXT NOT NULL DEFAULT '',
      documento   TEXT NOT NULL,            -- RUT sin puntos ni guion
      email       TEXT NOT NULL DEFAULT '',
      telefono    TEXT NOT NULL DEFAULT '',
      iglesia     TEXT NOT NULL DEFAULT '',
      comuna      TEXT NOT NULL DEFAULT '',
      region      TEXT NOT NULL DEFAULT '',
      cargo       TEXT NOT NULL DEFAULT '',
      templo_anexo TEXT NOT NULL DEFAULT '',
      grupo        TEXT NOT NULL DEFAULT '',
      movilizacion TEXT NOT NULL DEFAULT '',  -- movilización propia: 'Sí', 'No' o vacío
      observacion  TEXT NOT NULL DEFAULT '',
      origen      TEXT NOT NULL DEFAULT 'preinscrito',  -- o 'manual'
      tipo        TEXT NOT NULL DEFAULT 'General',
      creado      TEXT NOT NULL,
      ingreso     TEXT,                     -- NULL = todavía no ingresó (UTC)
      UNIQUE (evento_id, documento)
    );

    CREATE TABLE IF NOT EXISTS cedulas (    -- fotos JPEG; se borran junto con el asistente
      asistente_id INTEGER PRIMARY KEY REFERENCES asistentes(id) ON DELETE CASCADE,
      frente       BLOB NOT NULL,
      dorso        BLOB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS logos (id TEXT PRIMARY KEY, datos BLOB NOT NULL); -- PNG

    CREATE TABLE IF NOT EXISTS usuarios (
      id        INTEGER PRIMARY KEY,
      correo    TEXT NOT NULL UNIQUE,
      nombre    TEXT NOT NULL,
      clave     TEXT NOT NULL,
      rol       TEXT NOT NULL CHECK (rol IN ('admin', 'equipo')),
      principal INTEGER NOT NULL DEFAULT 0  -- cuenta definida en .env
    );
  `);
  actualizar(db);
  return db;
}

module.exports = { abrirDB, nuevoCodigo, TIPOS };
