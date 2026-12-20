---
name: movie-onboarding
description: Incorporar películas nuevas en media/peliculas/ (detectar, identificar, organizar, validar integridad, alternativas, metadatos, carátulas, compatibilidad, informe). Úsala cuando aparezcan archivos de película sueltos o carpetas nuevas.
---

# movie-onboarding

Una película es una entidad propia (`/api/movies`, `/movies/:id`), no una serie de 1 episodio. Internamente reutiliza el pipeline (un único "episodio" S01E01 con `mediaId`), así streaming, Range, FFmpeg, progreso, favoritos e historial funcionan igual.

## Estructura objetivo
`media/peliculas/Título original (Año)/{movie.ext, metadata.json, poster.jpg?, backdrop.jpg?}`. Se aceptan archivos sueltos (aviso `movie-extra`: "organízala").

## Flujo
1. **Detectar** (solo lectura): `node scripts/organize-movies.mjs` (inventario + dry-run; sin `--apply` no toca nada). Tráilers/samples se omiten; 0 bytes o conflictos abortan.
2. **Identificar**: título original + año. Mapea con `--movie "<archivo>=<Título (Año)>"`. Nunca inventes año; si no hay fuente fiable, pregunta.
3. **Organizar** (solo con autorización): `--apply` (SHA-256 antes/después, manifiesto `data/reorg/movies-*.json`, revierte con `--revert <manifiesto>`). El ID de película no cambia al organizar (`movieKey` quita extensión y "(YYYY)").
4. **Alternativas**: segundo archivo en la misma carpeta = alternativa; principal determinista: `preferredFile` > `movie.*` > ruta alfabética. Nunca por tamaño. No borrar.
5. **Metadatos** (`metadata.json`, ver `series-metadata`): title (es-LatAm), originalTitle, alternativeTitles, year, releaseDate, description, genres, director, studio, country, language, contentType (`anime`/`animation`/`live-action`), sources. Clasificación contentType por metadata, no por idioma. Clasificación de edad solo si hay fuente fiable. No sobrescribir válidos.
6. **Carátulas**: **TMDB primero** si está configurado (`/api/admin/artwork/tmdb/*`; remakes: el año decide, ambiguas a mano) y el motor local de fotogramas solo como respaldo (ver `series-artwork`); nunca sobrescribir aprobadas/manuales/bloqueadas sin confirmación.
7. **Compatibilidad** (`media-compatibility`): FFprobe, códecs, audio/subtítulos; archivos vacíos no generan trabajos.
8. **Validar** (`novaplay-validation`): `/api/movies`, Range 206, reproductor `/watch/<mediaId>`, favoritos/progreso (`novaplay-profiles`), Control Center (Biblioteca, Integridad). Pruebas en otro puerto con `DATA_DIR`.
9. **Informe**: detectadas, organizadas, alternativas, metadatos faltantes, carátulas (aplicadas desde TMDB, ambiguas pendientes, sin imagen válida), avisos.
   - Paso 6 es obligatorio: `/admin/artwork-tmdb` → Previsualizar todo → revisar → Aplicar (solo toca lo que no tiene origen `tmdb`). Remakes/secuelas: el año decide; si dudas, a mano en el Studio.

## Reglas
Solo lectura sobre vídeos salvo `organize-movies.mjs`. Sin Internet en la app; investigación una vez. No descargar ni crear películas inexistentes.
