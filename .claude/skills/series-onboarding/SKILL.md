---
name: series-onboarding
description: Flujo central para incorporar series nuevas a NovaPlay — detecta carpetas sin procesar, las organiza por temporadas, crea metadatos y descripción en español, revisa carátulas y valida el catálogo. Úsala cuando el usuario añada series a media/serie/ o pida preparar/incorporar/organizar una serie nueva.
---

# series-onboarding — incorporar series nuevas

Orquesta las skills especializadas (`series-organization`, `series-metadata`, `series-artwork` y `media-compatibility`). No duplica sus procedimientos: **léelas y síguelas** en este orden.
Todo es local: el proyecto no usa Git remoto ni GitHub, no se hacen commits/push, y las skills viven solo en `.claude/skills/` de este proyecto.

## Antes de empezar
1. Leer `AGENTS.md` (restricciones sobre medios y seguridad) y `README.md` si no se conocen.
2. **Descubrir qué hay pendiente** (solo lectura, sin hardcodear series ni cantidades):
   ```bash
   node scripts/library-audit.mjs            # estructura + metadata + imágenes de TODAS las series
   ```
   «Pendiente» = estructura no estándar, `metadata.json` ausente o incompleto, o problemas. Procesar también cualquier serie nueva que aparezca, aunque el usuario no la nombre.
   Si el usuario añadió archivos mientras se trabaja, volver a auditar antes de cerrar.
3. Con NovaPlay en marcha (`./start.sh`) el script de reorganización puede anotar los IDs previos (progreso). Si no está, arrancarlo o avisar.

## Flujo (por cada serie pendiente) — 12 pasos
| Paso | Skill | Salida |
|---|---|---|
| 1. Descubrimiento | (este) | `library-audit` + inventario: qué carpetas están sin procesar |
| 2. Extracción | (este) | Descomprimir ZIP/partes en carpeta propia; dejar el original según pida el usuario |
| 3. Organización | `series-organization` | `Season NN/SxxEyy.ext`, `Specials/`, manifiesto en `data/reorg/` |
| 4. Validación de integridad | `series-organization` | SHA-256 antes/después, idempotencia, sin pérdidas |
| 5. Metadatos de serie | `series-metadata` | `metadata.json` (descripción 60–100 palabras, géneros, año, estudio, fuentes) |
| 6. Metadatos de temporada | `series-metadata` | Nº de temporadas/especiales/OVA y numeración (absoluta vs. por temporada) confirmados con fuentes |
| 7. Títulos de episodios | `series-metadata` | `episodes.json` vía `scripts/episode-metadata.mjs` (solo títulos verificados; origen del idioma) |
| 8. Descripciones de episodios | `series-metadata` | Sinopsis breves originales y `airDate` contrastadas, sin spoilers |
| 9. Carátulas | `series-artwork` | **TMDB primero** si `artwork/tmdb/status.configured` (preview → revisar → aplicar); fotogramas solo como respaldo; copiar a la serie solo si el usuario lo quiere permanente |
| 10. Compatibilidad | `media-compatibility` | `library-audit --compat`: vacíos, modo previsto por episodio |
| 11. Actualización del catálogo | (este) | `POST /api/library/refresh`, `episode-metadata.mjs report` |
| 12. Validación final | (este) | catálogo, API, UI, pruebas (abajo) |

Los pasos 7–8 son opcionales si no hay fuente fiable: sin dato verificable el episodio queda «Episodio N». Nada de esto depende de Claude en tiempo de ejecución:
NovaPlay solo lee los JSON locales.

### Reglas de decisión
- **Organización**: siempre dry-run primero. `--apply` solo con autorización explícita del usuario (la invocación de esta skill **no** la implica salvo que lo diga: «aplica», «organiza»).
  Si la identificación es inequívoca (nombres con número, subcarpeta que dice ser la continuación, OVA/película reconocible) proponer el plan completo y aplicar tras el visto bueno;
  si hay ambigüedad (nombres sin número, subcarpetas sin pista, posibles duplicados, subtítulos) **dejar el archivo intacto y reportar**. Nunca asignar temporadas arbitrariamente.
- **Metadatos**: verificar identidad antes de escribir; no inventar; sin APIs en el backend.
- **Imágenes**: nunca sobrescribir ni borrar las del usuario; una imagen mala se reporta, no se borra.
- **Carpeta con nombre feo** (`zoids`, `[Grupo] Serie`): no renombrar la carpeta (cambiaría el ID de la serie y los favoritos). El nombre mostrado se fija con `title` en `metadata.json`.

## Validación final
1. `node scripts/library-audit.mjs --strict` → sin pendientes (o pendientes explicados).
2. Integridad: comparar inventario global previo vs. posterior (ningún SHA-256 perdido); la reorganización es idempotente (segunda ejecución → «Nada que hacer»).
3. Catálogo (NovaPlay en marcha): `POST /api/library/refresh` → `GET /api/series` con las temporadas/episodios esperados, `GET /api/library/issues` sin incidencias de numeración, `pendingJobs: 0`.
4. Compatibilidad: `node scripts/library-audit.mjs "<Serie>" --compat` (¿archivos de 0 bytes? ¿qué modo usará cada episodio?). El motor de reproducción adapta solo (sin Claude y sin convertir a mano); si el audit marca vacíos, avisar al usuario.
5. UI en el navegador: Home, ficha (descripción, géneros, temporadas), búsqueda por un título alternativo, reproducción de un episodio (HTTP Range 206 o «Preparando vídeo…» si hay que adaptarlo) y que el progreso/favoritos previos siguen.
6. `npm run typecheck && npm test && npm run build` si se tocó código.

## Informe final
Series procesadas y su estado; estructura antes/después; archivos ambiguos o faltantes; metadatos de serie y de episodios (cobertura con `episode-metadata.mjs status`) con sus fuentes y campos omitidos; carátulas; manifiestos generados;
resultado de las validaciones; limitaciones y decisiones que correspondan al usuario.

## Integridad antes de dar la serie por incorporada
- Sin archivos vacíos ni ilegibles: `node scripts/library-audit.mjs` o `/admin/library` → **Integridad** (0 bytes = crítico: no se puede reproducir; recuperar con `scripts/recover-empty.mjs`, ver `docs/control-center/RECOVERY-KAIJU.md`).
- FFprobe válido (la auditoría «con FFprobe» analiza los episodios sin analizar) y compatibilidad (`media-compatibility`).
- Duplicados: `/admin/library` → **Duplicados** (tamaño → SHA-256; nunca se borra nada).
- Títulos y sinopsis: `/admin/metadata` (cobertura) y la skill `series-metadata`; registra las fuentes.
- Incluye en el informe final el resultado de integridad (detectados / válidos / reproducibles / vacíos / huecos).

## Capítulos nuevos en series ya procesadas
No dar una serie por procesada solo porque ya tenga `metadata.json` o `episodes.json`. En cada auditoría:
1. `node scripts/library-audit.mjs` y `node scripts/episode-metadata.mjs status` → comparar **episodios en disco** contra **entradas de `episodes.json`** (título real y sinopsis); lo que sobre o falte es trabajo pendiente.
2. Archivos con nombres no estándar dentro de una serie ya organizada (`001 Título.mp4`, `12.mp4`): `reorganize-series.mjs` en simulación y, con autorización, `--apply` solo sobre esa serie.
3. Para cada episodio nuevo evaluar temporada, número, título real, sinopsis, título original y fuente (ver `series-metadata`); después `POST /api/library/refresh` y comprobar miniaturas.
4. Actualizar `docs/control-center/METADATA-COVERAGE.md` y el avance en `progress.json`.

## Regla permanente de carátulas (Fase 6)
Al incorporar capítulos nuevos a una serie existente, al actualizar metadatos o al refrescar el catálogo **no se reemplazan carátulas válidas**. Para una serie nueva: genera candidatos con `scripts/artwork-candidates.mjs`, revisa la hoja de contactos y elige el poster; una carátula propia en `media/` (vertical 2:3 / horizontal 16:9) siempre manda y no se sobrescribe. Detecta además: nuevas temporadas, nuevos capítulos de series existentes (compara archivos vs `episodes.json`), metadatos y artwork faltantes.

## Fase 6 — clasificación
- Al crear `metadata.json` de una serie nueva añade `contentType` (`anime` / `tv` / `western-animation` / `unknown`) con evidencia (ver `series-metadata`). Sin evidencia, déjalo `unknown`: no se mostrará en el filtro de tipo.
- Tras incorporar episodios: `POST /api/library/refresh`, espera `pendingJobs: 0` y comprueba que no haya miniaturas faltantes. Un fallo de miniatura guardado se reintenta una vez por arranque del servidor.

## Reglas permanentes (incorporación incremental)
- Revisa solo las series nuevas o con incidencias; no repitas trabajo ya hecho ni regeneres carátulas aprobadas.
- Antes de aplicar, resuelve temporadas partidas, especiales y duplicados según `series-organization`; los archivos de 0 bytes no se procesan (ver `media-compatibility`).
- No asignes títulos/sinopsis de un episodio a otro: si la numeración es dudosa, deja el archivo como `pending-classification` y no importes metadatos hasta confirmarla con la fuente.

## Películas (Fase 7)
Las películas (`media/peliculas/`) siguen su propio flujo: skill `movie-onboarding`.

## Carátulas: TMDB primero (2026-12-18)
Con `TMDB_READ_ACCESS_TOKEN` configurado, cada serie nueva busca sus imágenes (poster, backdrop, logo, temporadas) en TMDB **antes** de conformarse con los fotogramas: `POST /api/admin/artwork/tmdb/bulk/preview {ids:[…]}` → revisar → `bulk/apply` (o Studio por serie). Ambiguas = a mano. Sin token: flujo local de siempre. Ver `series-artwork` y `docs/control-center/TMDB-ARTWORK.md`.

### Paso obligatorio del onboarding (catálogo ya procesado)
El catálogo existente se aplicó a TMDB el 2026-12-18 (80 series + 11 películas en `tmdb`). Para una serie/película **nueva**, tras metadatos y antes de dar por cerrado el informe: `/admin/artwork-tmdb` → **Previsualizar todo** (solo propone lo que aún no tiene origen `tmdb` ni imagen aprobada/bloqueada) → revisar coincidencias → **Aplicar**. Anota en el informe: aplicadas, ambiguas (a mano en el Studio) y sin imagen válida. Nunca autoseleccionar ambiguas ni pisar bloqueadas. Pendientes de 2026-12-18 (ambigüedad real, a mano): ninguna.
