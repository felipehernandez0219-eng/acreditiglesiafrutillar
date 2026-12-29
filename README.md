# acreditiglesiafrutillar

Plataforma de acreditación de asistentes de la Iglesia Metodista Pentecostal de Chile, Frutillar.

Plataforma web para inscribir personas a un evento, entregarles una credencial con código QR y controlar su ingreso.

## Ponerla en marcha

Necesitas [Node.js](https://nodejs.org) 22.13 o superior.

1. Instala las dependencias: `npm install`
2. Copia `.env.example` como `.env` y escribe tu correo (`CORREO_ADMIN`) y contraseña (`CLAVE_ADMIN`). Es la cuenta principal.
3. Opcional, crea un evento de ejemplo: `npm run demo`
4. Inicia: `npm start` y abre http://localhost:3000

Si no defines la contraseña, se genera una temporal y se muestra en la terminal, junto al correo.

Las cuentas de quienes acreditan se crean en **Administración > Equipo**. Si olvidas la contraseña principal, cámbiala en `.env` y reinicia.

## Cómo se usa

| Quién | Dónde | Qué hace |
|---|---|---|
| Administración | `/admin` | Crea eventos, agrega o importa asistentes, imprime credenciales, exporta |
| Asistente | `/e/...` (enlace de cada evento) | Se inscribe y recibe su credencial con QR |
| Equipo | `/acreditar` | Elige el evento y usa **Pre-inscritos** (buscar, escanear, marcar presente) o **Registro manual** |

- El código QR para inscribirse está en **Administración > Ver código QR**: se imprime como cartel o se descarga.
- Para probar desde un teléfono, conéctalo al mismo wifi y abre la dirección que muestra la terminal.
- **Diseñar credencial** (Administración) cambia logo, textos, colores y tipos, para un evento o para todos. El cambio también se ve en las credenciales ya entregadas; el código QR no cambia.
- **Campos del formulario** (al crear o editar un evento) define qué datos son obligatorios, opcionales u ocultos en Registro manual, la inscripción pública y Agregar asistente. RUT, nombres y primer apellido se piden siempre. Los eventos creados antes de esta opción conservan sus campos. Ocultar un campo no borra lo ya guardado.
- **Exportar a Excel** descarga un `.xlsx` con todos los datos, también los de campos ocultos (hora de ingreso en hora de Chile). **Importar lista** acepta `.xlsx` y CSV, y reconoce una lista exportada; solo exige RUT y nombres. Los ingresos y códigos no se importan.
- Cada credencial sirve para **un ingreso**. Administración puede anularlo.
- Las cuentas de equipo no pueden crear eventos, eliminar ni exportar, pero sí ver la lista de asistentes.
- El RUT se valida con su dígito verificador y no puede repetirse dentro de un evento.
- Al escribir el RUT en **Registro manual** o **Agregar asistente**, se completan los datos de esa persona si ya estuvo en otro evento o en una lista importada. No ocurre en la inscripción pública, para no mostrar datos de otras personas.
- **Fotografiar cédula** (Registro manual) toma ambos lados, completa RUT, nombres y apellidos, y guarda las fotos con el asistente. La lectura se hace en el mismo servidor, sin enviar nada a internet. Siempre hay que revisar los datos.
- Las fotos de cédulas solo las ve y las borra **Administración** (botón **Cédula** en la lista). Al eliminar al asistente se borran también.
- Los lectores QR USB también funcionan: deja el cursor en el campo de búsqueda.

## Publicarla en internet

- Los celulares **solo permiten usar la cámara con HTTPS** (en `localhost` funciona sin él).
- Detrás de un proxy con HTTPS, define `DETRAS_DE_PROXY=1`.
- El servidor necesita disco persistente: todo se guarda en `datos/acreditacion.db`. Usa `RUTA_DB` para cambiar la ubicación.
- Define `URL_PUBLICA` con la dirección definitiva antes de imprimir los códigos QR de inscripción.
- Usa una sola instancia del servidor. Las sesiones viven en memoria: al reiniciar hay que volver a entrar.
- Copia de seguridad: detén el servidor y copia la carpeta `datos/`.
- Se guardan datos personales y fotos de cédulas: usa claves largas, pide permiso a cada persona, borra las fotos cuando ya no hagan falta e infórmate de la ley de protección de datos. Las fotos no están cifradas en el disco: protege el equipo y las copias de seguridad.

## Archivos

- `server.js` arranque · `app.js` rutas y reglas · `db.js` base de datos · `campos.js` campos del formulario · `excel.js` y `csv.js` importar/exportar · `rut.js` RUT · `cedula.js` lectura de la cédula · `diseno.js` diseño de la credencial · `claves.js` contraseñas · `red.js` dirección en el wifi
- `public/` pantallas (HTML, CSS y JavaScript sin framework)
- `public/marca/` logo, emblema y tipografía; los colores están al inicio de `public/estilo.css`
- `test/` pruebas: `npm test`
