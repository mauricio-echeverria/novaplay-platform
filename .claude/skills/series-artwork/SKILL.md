---
name: series-artwork
description: Prepara la carátula (poster.jpg), el fondo (backdrop.jpg) y revisa las imágenes de una serie de la biblioteca local de NovaPlay (media/serie/). Úsala cuando se añada una serie o temporada, o falten o estén mal las imágenes de una serie.
---

# series-artwork — carátulas de una serie en NovaPlay

Procedimiento para Claude Code. **No es el Artwork Service de la aplicación** (`backend/src/library/artwork/`), que corre dentro del servidor,
genera carátulas de respaldo automáticamente y no depende de ningún agente. Esta skill solo sirve para dejar en `media/serie/<Serie>/` archivos
**permanentes y revisados** (`poster.jpg`, `backdrop.jpg`) cuando se quiere mejor resultado que el automático. NovaPlay funciona igual sin ejecutarla.
Para la estructura de carpetas ver `series-organization`; para textos, `series-metadata`.

## Reglas inquebrantables
- **Nunca** modificar, mover, renombrar ni borrar vídeos. Solo se **añaden** imágenes.
- **Nunca** sobrescribir una imagen que el usuario ya puso (`poster.*`, `cover.*`, `folder.*`, `<Serie>.jpg`, `backdrop.*`, `fanart.*`, `banner.*`, `logo.*`). Comprobar antes con `ls`.
- No regenerar lo que ya existe y es válido.
- No descargar nada por tu cuenta ni usar servicios externos, salvo **TMDB a través de NovaPlay** (Control Center) cuando `TMDB_READ_ACCESS_TOKEN` está configurado (ver «TMDB primero»). No inventar sinopsis ni títulos.
- No hacer commits ni push (los medios y `data/` están en `.gitignore`).
- Honestidad: el arte generado es una **composición local** hecha con fotogramas reales de los episodios (FFmpeg + sharp). No es arte oficial ni de IA; no presentarlo como tal.

## Estándar de carpetas
```text
media/serie/<Serie>/
├── poster.jpg            2:3, ~1000×1500
├── backdrop.jpg          16:9, ~1920×1080
├── logo.png              opcional, fondo transparente
├── metadata.json         ver series-metadata
├── Season 01/            (season-poster.jpg opcional) S01E01.mp4 …
└── Specials/S00E01.mp4   temporada 0
```
También se reconocen `Season 1/01.mp4`, `Temporada 1/01.mp4`, `Temporada 0` y `01x01` (pero el estándar es `SxxEyy`). Si la carpeta contradice al archivo (p. ej. `Season 02/S01E05.mp4`) el escáner usa el archivo y lo **informa** en `GET /api/library/issues`; no corregirlo en silencio.

## Procedimiento
1. **Identificar la serie**: carpeta bajo `media/serie/`. Listar su contenido (`ls -la`, ignorando `.DS_Store`).
2. **Revisar temporadas**: si hace falta reorganizar, seguir `series-organization` (primero dry-run; `--apply` solo con autorización).
3. **Detectar imágenes**: ¿existe poster/backdrop/logo? Validar que sirven: poster vertical (alto ≥ ancho), backdrop apaisado (ancho/alto ≥ 1.3), sin bordes de
   carátula de DVD, QR, lomo ni texto promocional. Una imagen inválida **no se borra**: se informa al usuario (el servidor la rechaza y la lista en
   `/api/library/issues` como `artwork-rejected`). Ejemplo típico: una imagen horizontal llamada `<Serie>.jpg` no sirve de poster; se deja y se reporta.
4. **Arrancar NovaPlay** (`./start.sh` o `npm run dev`) y esperar a `pendingJobs: 0` en `GET /api/library`. El Artwork Service genera en
   `data/generated-artwork/<series-id>/` el `poster.jpg`, `backdrop.jpg` y `season-NN.jpg` que falten (necesita FFmpeg: `brew install ffmpeg`).
5. **Revisar visualmente** `data/generated-artwork/<series-id>/poster.jpg` y `backdrop.jpg`:
   - Poster: ~1000×1500, título completo y legible, sin subtítulos ni marcas de agua del vídeo, sin caras cortadas.
   - Backdrop: ~1920×1080, sujeto hacia la derecha, espacio libre a la izquierda para título y botones, no un poster difuminado.
   - Si no gustan: **no editar a mano**. Orden de preferencia: 1) Control Center → Carátulas (ver «Motor inteligente» abajo); 2) una imagen propia; 3) ajustar el generador (subir `GENERATOR_VERSION` en `GeneratedStore.ts` regenera TODAS las series: solo si el cambio es general).
6. **Copiar a la serie solo si faltan y el usuario lo quiere permanente**:
   ```bash
   S="media/serie/<Serie>"; G="data/generated-artwork/<series-id>"
   [ -e "$S/poster.jpg" ]   || cp "$G/poster.jpg"   "$S/poster.jpg"
   [ -e "$S/backdrop.jpg" ] || cp "$G/backdrop.jpg" "$S/backdrop.jpg"
   ```
   A partir de ahí NovaPlay usa los locales (`artworkSource: "local"`) y borra los generados redundantes.
7. **Verificar**: `curl localhost:3000/api/series` → `hasCustomPoster: true`, `posterUrl`/`backdropUrl` presentes. Comprobar Home y la ficha en el navegador.

## Qué hace el servidor por su cuenta
Prioridad del poster: **local del usuario > generado desde fotogramas > SVG tipográfico**. Backdrop: local > generado. Miniaturas (`data/thumbnails/`), FFprobe
(`data/media-info/`) y artwork se procesan en segundo plano con concurrencia limitada y caché; el catálogo está disponible de inmediato y se enriquece después.
Todas las series usan el mismo generador (mismo degradado, mismo título en Bebas Neue, barra de acento): no mezclar estilos a mano.

## Motor inteligente (v2) y Artwork Manager
`FrameArtworkService` (motor 2) analiza cada fotograma candidato en local (sin IA en la nube ni OpenCV): nitidez (varianza del laplaciano y proporción de detalle fino),
contraste, exposición, saliencia (bordes + saturación + figura/fondo + mapa de tonos de piel), «parece créditos», hash perceptual para descartar duplicados (Hamming ≤ 8)
y representatividad por histograma de tono. Después busca una ventana de recorte (poster 2:3, backdrop 16:9) que no corte al sujeto.
- **Una carátula buena no se toca**: `GENERATOR_VERSION` sigue igual, así que no se regenera sola. Las elegidas desde el admin quedan **fijadas** (`origin: admin-selected|admin-restored` en `meta.json`).
- **Límite honesto**: sin detección de caras entrenada la selección es heurística. Falla con tomas llenas de gente o fuentes de baja resolución (Evangelion 480p). Un fotograma 16:9 solo deja el **37,5 %** del ancho para un poster 2:3: elegir tomas con **un** personaje.
- **Flujo recomendado** (requiere `npm run admin:set-password` una vez): `/admin/artwork/<serie>` → «Buscar candidatos» → mirar la hoja de contactos (12 fotogramas) → elegir uno y **mover el encuadre azul** hasta el personaje → Confirmar.
  Por API: `POST /api/admin/artwork/:id/select {confirm:true, kind, candidateId, focusX?}` (`focusX` 0–1 solo para poster). Todo queda en `data/generated-artwork/<id>/` (`history/` guarda hasta 5 versiones por tipo → «Restaurar» / «Comparar»); **nunca** en `media/`.
- **Validar siempre con la vista**: componer una hoja de contactos antes/después y mirarla (caras completas, nitidez, sin subtítulos). Depuración: `NOVAPLAY_DEBUG_ART=1` imprime los 6 mejores candidatos con sus puntuaciones.
- Cuidado con el historial: cada selección archiva la versión anterior y el límite es 5; tras muchos intentos se pierde el original automático. Restaurarlo antes de seguir probando si no gusta el resultado.
- Casos conocidos: Vampire Knight y Akikan mejoraron con selección manual (personaje principal y encuadre manual); Evangelion sigue limitado por la resolución de la fuente.

## Fase 6 — Preservación, procedencia y revisión visual

**Regla permanente:** incorporar episodios, actualizar metadatos, cambiar el título, subir `GENERATOR_VERSION` o refrescar el catálogo **no sustituye** carátulas válidas. Una imagen generada solo se rehace si falta o el administrador lo pide (`force`); las `admin-selected`/`admin-restored`/`locked` nunca se tocan sola. Toda sobrescritura archiva antes la anterior en `history/` (5 por tipo).

- Procedencia en `meta.json › origin[poster|backdrop]`: `kind`, `source{season,episode,seconds}`, `generator`, `sha256`, `approved`, `locked`, `previous`. Las imágenes anteriores a la Fase 6 no tienen `generator/sha256`: no se inventan.
- `poster-base.jpg` (recorte 1000×1500 sin texto) permite **recomponer** la identidad (barra #7C3AED, #A78BFA) sin reelegir fotograma (`POST /api/admin/artwork/:id/recompose`, botón «Recomponer identidad»). Los posters antiguos no tienen base: se conservan tal cual.
- Flujo de revisión (sin tokens de backend, sin servicios cloud): `node scripts/artwork-candidates.mjs "<serie>" --out <hoja.jpg>` genera 12 candidatos (de varios episodios y momentos) + hoja de contactos; **mira la hoja** y elige; `... --apply cNN [--focus 0-1] [--lock]` aplica con recorte 2:3 que excluye la franja de subtítulos. Una puntuación alta no garantiza un buen personaje: decide con la vista y ajusta `--focus` si el recorte corta la cara.
- Aprobar/Bloquear en el Artwork Studio (`POST /artwork/:id/state`). Para regenerar una imagen bloqueada hay que desbloquearla antes.
- Solo se procesan series nuevas o imágenes que requieran revisión: nunca regeneres toda la biblioteca.

## Imágenes horizontales (reglas permanentes)
- Una imagen apaisada NO se acepta como carátula (`artwork-rejected`), pero puede servir de **fondo (backdrop)** si se revisa visualmente y se copia a `backdrop.jpg`. Nunca sustituye una carátula aprobada o manual ni se regenera en masa.
- El aviso `artwork-rejected` es informativo y ya conocido: solo se registra al aparecer por primera vez.

## Películas (Fase 7)
Las películas usan el mismo motor: poster 2:3 y backdrop 16:9 en `media/peliculas/<carpeta>/`. Las carátulas existentes/aprobadas no se regeneran; el Artwork Manager acepta IDs de película (`getContainer`). Ver `movie-onboarding`.

## TMDB primero (Online Artwork Integration, 2026-12-18)
Doc completo: `docs/control-center/TMDB-ARTWORK.md`. **Si TMDB está configurado, para toda serie/película nueva busca primero allí** y deja la generación con fotogramas
como último recurso. Comprueba con `GET /api/admin/artwork/tmdb/status` (`configured`); si es `false`, sigue el flujo local de arriba y avisa al usuario de que puede activarlo.
- Prioridad: **manual aprobada/bloqueada > TMDB descargada y aprobada > local válida > fotogramas**. Nunca reemplazar bloqueadas sin confirmación explícita del usuario (`force`).
- Flujo: `POST artwork/tmdb/bulk/preview {ids:[<id>], language}` (no escribe) → **revisar** coincidencias y miniaturas (una coincidencia ambigua se resuelve a mano en `/admin/artwork/<id>`; remakes: el año decide) → `bulk/apply`. Una por una: Studio → «Buscar en TMDB» → comparar → «Descargar y aplicar».
- Revisión visual obligatoria: sin marcas de agua, sin disco/caja de DVD, sin título duplicado si se puede evitar (backdrop «sin texto»), poster vertical 2:3, backdrop 16:9, logo PNG transparente.
- Todo queda en `data/generated-artwork/<id>/` (+ procedencia en `meta.json`); `media/` no se toca; «Quitar TMDB» y el historial permiten volver atrás. El escaneo normal nunca sustituye nada.
- Nunca imprimir ni guardar el token; el piloto/masivo completo solo con aprobación del usuario; actualizaciones masivas con concurrencia limitada (el cliente ya respeta el límite de TMDB).
- Mantener la atribución de TMDB (aviso en el Studio; logo oficial en `frontend/public/tmdb-logo.svg`).
