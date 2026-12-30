// Campos del formulario que cada evento puede pedir, dejar opcionales u ocultar.
// RUT, nombres y primer apellido no están aquí: siempre se piden.
const CAMPOS = {
  segundo_apellido: 'Segundo apellido', iglesia: 'Iglesia', comuna: 'Comuna', region: 'Región', cargo: 'Cargo', templo_anexo: 'Templo',
  grupo: 'Grupo/Departamento', movilizacion: 'Movilización propia', email: 'Correo', telefono: 'Teléfono',
};
// Se guarda en templo_anexo: 'Templo Matriz' o el nombre del templo anexo.
const TEMPLO_MATRIZ = 'Templo Matriz';
const ESTADOS = ['obligatorio', 'opcional', 'oculto'];
const todos = estado => Object.fromEntries(Object.keys(CAMPOS).map(k => [k, estado]));

// Un evento nuevo empieza pidiendo solo el correo.
const CAMPOS_INICIALES = { ...todos('oculto'), email: 'obligatorio' };

// Campos de un evento en un formulario: 'publico', 'manual' o 'agregar' (Administración).
// Los eventos creados antes de esta opción (campos = NULL) conservan los que tenía cada formulario.
function camposDe(evento, formulario) {
  if (evento.campos) return { ...todos('oculto'), ...JSON.parse(evento.campos) };
  const deCargo = formulario === 'manual' ? 'opcional' : 'oculto';
  return { ...todos('opcional'), grupo: 'oculto', movilizacion: 'oculto', cargo: deCargo, templo_anexo: deCargo,
    email: formulario === 'publico' ? 'obligatorio' : 'opcional' };
}

// Este archivo también se usa en el navegador (/lib/campos.js).
if (typeof module !== 'undefined') module.exports = { CAMPOS, TEMPLO_MATRIZ, ESTADOS, CAMPOS_INICIALES, camposDe };
