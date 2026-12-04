# Sistema Digital de Consulta de Auditoría

Biblioteca digital y asistente conversacional sobre el manual de auditoría externa PLA/FT/FPADM.
No requiere instalar paquetes: solo Node.js 18.17 o posterior.

## Puesta en marcha

1. Instale Node.js desde https://nodejs.org (versión LTS).
2. Descomprima esta carpeta y abra una terminal dentro de ella.
3. Copie `.env.example` como `.env` y complete `ANTHROPIC_API_KEY` y `ADMIN_TOKEN`.
4. Ejecute `npm start` (o `node server.js`).
5. Abra http://localhost:3000.

Sin clave de API, la biblioteca y el buscador funcionan y el asistente muestra los fragmentos
del manual relacionados, sin redactar una respuesta.

## Actualizar el manual

En el sitio: **Documento y versiones** → clave de administrador → elegir el `.docx` → **Procesar y activar**.
Se muestran las omisiones y observaciones detectadas, y se puede volver a una versión anterior.

Requisitos del Word para que la estructura se reconozca:
- Cada capítulo usa el estilo «Título 1».
- Los apartados usan «Subtítulo»/«Título 2» o empiezan con su numeración (por ejemplo, 8.2.1).
- Las tablas pegadas como imagen EMF (desde Excel) se reconstruyen como texto; revíselas tras cargar.
  Las imágenes PNG/JPG se muestran, pero su texto no es consultable.

Para revisar un archivo antes de cargarlo: `node scripts/inspect.js archivo.docx`.

## Cómo funciona el asistente (RAG)

1. `lib/docx.js` convierte el Word en capítulos, apartados y bloques.
2. `public/rag.js` divide el contenido en fragmentos y los ordena por relevancia (BM25 en español).
   Es búsqueda por palabras, no por vectores: no requiere otros servicios.
3. `server.js` envía a la API de Claude los fragmentos más relevantes junto con las reglas
   (citar capítulo y apartado, no inventar, separar la explicación general).

Las reglas reducen el riesgo de errores, pero no lo eliminan: verifique la cita antes de usar una respuesta.

## Seguridad

- La clave de la API solo se lee en el servidor; nunca se envía al navegador.
- `.env` está excluido de Git. No lo comparta.
- Por defecto el servidor solo acepta conexiones desde su propio equipo (`HOST=127.0.0.1`).
- **El sitio no tiene inicio de sesión para lectores.** Antes de publicarlo en una red o en Internet,
  colóquelo detrás de HTTPS y de un control de acceso (proxy o proveedor de identidad).
- Cada consulta envía a la API de Claude la pregunta y los fragmentos del manual.
  No escriba datos de clientes ni información reservada en el asistente.

## Pruebas

`npm test` comprueba la conversión del documento, la búsqueda y el servidor con una API simulada.
Las pruebas del documento corresponden a la versión inicial incluida en `data/seed/`.

## Versión de demostración

`npm run demo` genera `dist/index.html`, un solo archivo con el contenido incrustado.
