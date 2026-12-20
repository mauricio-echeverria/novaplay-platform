# Incorporar series y películas

Esta guía explica cómo se estructura la biblioteca, cómo añadir contenido nuevo y dos formas de hacerlo:

- **Método A:** con Claude Code y las skills del proyecto (asistido, con revisión).
- **Método B:** sin Claude Code, con los scripts de `scripts/` y el Control Center.

NovaPlay **no modifica tus vídeos**. Las reorganizaciones solo ocurren con tu autorización, siempre con simulación previa y manifiesto
reversible en `data/reorg/`.

## Estructura

Estas rutas están verificadas contra el escáner (`backend/src/library/`):

```
media/                       ← MEDIA_ROOT y MOVIES_ROOT en .env (pueden estar en un disco externo)
  serie/                     ← MEDIA_ROOT (por defecto ./media/serie)
    Log Horizon/             ← una carpeta por serie; el nombre de la carpeta es su identificador
      Season 01/             ← "Season NN" o "Temporada NN" (también S01, T1)
        S01E01.mp4           ← SxxEyy (también NxM, p. ej. 1x01)
        S01E02.mp4
      Season 02/
        S02E01.mp4
      Specials/              ← opcional: especiales (S00)
      metadata.json          ← título, sinopsis, géneros, año, estudio… (opcional)
      episodes.json          ← títulos y sinopsis por episodio (opcional)
      poster.jpg             ← carátula vertical 2:3 (opcional; también cover/folder)
      backdrop.jpg           ← fondo horizontal 16:9 (opcional; también fanart/banner)
  peliculas/                 ← MOVIES_ROOT (por defecto, junto a serie/)
    Nombre de película (2024)/   ← "Título (Año)": el año mejora la identificación
      pelicula.mp4           ← archivo principal (si hay varios: movie.* o el aprobado en el Control Center)
      metadata.json          ← opcional
      poster.jpg             ← opcional
      backdrop.jpg           ← opcional
```

Reglas prácticas:

- **Formatos:** `.mp4` (H.264 + AAC) se reproduce directamente. `.mkv`, `.avi` y otros se adaptan con FFmpeg (remux o transcodificación)
  y la primera reproducción tarda más. Ver skill `media-compatibility`.
- **Archivos de 0 bytes** no se reproducen; la auditoría los marca como críticos.
- **Muestras y tráilers** dentro de la carpeta se ignoran en las películas.
- **Película suelta** en `peliculas/` (sin carpeta) genera un aviso: organízala con `scripts/organize-movies.mjs`.
- Las carátulas **existentes no se regeneran** al escanear; solo se generan si faltan.

## Antes de empezar

```bash
node scripts/library-audit.mjs          # estructura, metadatos, imágenes y problemas (solo lectura)
```

Si NovaPlay ya está en marcha, pulsa **Escanear biblioteca** en la cabecera o llama a `POST /api/library/refresh`.

---

## Método A: con Claude Code

Requisito: Claude Code abierto en la raíz del proyecto. Las skills viven en `.claude/skills/`.

### Qué skill usar

| Tarea | Skill | Cómo pedirla |
|---|---|---|
| Serie nueva de principio a fin | `series-onboarding` (coordina las demás) | «Incorpora la serie `Log Horizon` con series-onboarding» |
| Organizar temporadas y nombres | `series-organization` | «Organiza `Log Horizon` con series-organization (simulación primero)» |
| Títulos, sinopsis, metadatos | `series-metadata` | «Completa los metadatos de `Log Horizon` con series-metadata» |
| Carátulas y fondos | `series-artwork` | «Prepara carátula y fondo de `Log Horizon` con series-artwork» |
| Películas nuevas | `movie-onboarding` | «Incorpora la película `Nombre (2024)` con movie-onboarding» |
| Archivos que no reproducen | `media-compatibility` | «Revisa la compatibilidad de `Log Horizon` con media-compatibility» |
| Verificación final | `novaplay-validation` | «Valida la biblioteca con novaplay-validation» |
| Instalación nueva | `novaplay-installation` | Ver [`INSTALLATION.md`](INSTALLATION.md) |

Puedes invocar cualquier skill escribiendo `/<nombre>` en Claude Code, o pedirla en lenguaje natural.

### Procedimiento que siguen las skills

1. **Identificar** la serie: nombre de carpeta, nº de episodios por temporada, resolución y duración (FFprobe).
2. **Organizar temporadas**: `Season NN/SxxEyy.ext` y `Specials/`. Siempre simulación; `--apply` solo con tu autorización.
3. **Normalizar nombres de episodios** y comprobar la integridad (SHA-256 antes y después; el proceso es idempotente).
4. **Detectar episodios faltantes o duplicados** (huecos de numeración en `library-audit`, pestaña Integridad en el Control Center).
5. **Detectar archivos dañados o vacíos** (0 bytes, FFprobe fallido) y no procesarlos.
6. **Importar títulos y sinopsis** solo de fuentes verificables (mínimo dos). Sin dato verificable, el episodio queda como «Episodio N».
   **No se introducen numeraciones ambiguas sin validación:** si la numeración del disco no coincide con la fuente, se deja intacto y se reporta.
7. **Carátulas y fondos desde TMDB** (si hay token) o generadas desde fotogramas; nunca se sobrescriben las aprobadas.
8. **Miniaturas**: FFmpeg genera las de los episodios al escanear.
9. **Actualizar el catálogo** (`POST /api/library/refresh`) y comprobar `pendingJobs: 0`.
10. **Validar** en el navegador: ficha, búsqueda por títulos alternativos y reproducción con HTTP Range.

Límite: las skills investigan con acceso web. Si no hay acceso, dejan los campos vacíos y lo indican en el informe.

---

## Método B: sin Claude Code

NovaPlay funciona completo sin ninguna herramienta de IA. Todo lo siguiente se hace con scripts o con el Control Center.

### 1. Añadir archivos

Copia tus vídeos siguiendo la [estructura](#estructura) (con el Finder, el Explorador o la terminal). Luego escanea.

### 2. Comprobar y escanear

```bash
node scripts/library-audit.mjs                 # problemas de estructura, metadatos e imágenes
node scripts/library-audit.mjs "Log Horizon" --compat   # compatibilidad de una serie
```

En el Control Center: **Biblioteca** (escaneo y estado) e **Integridad** (archivos vacíos, huecos y duplicados).

### 3. Organizar (opcional)

Solo si tus archivos no siguen la estructura:

```bash
node scripts/reorganize-series.mjs "media/serie/Log Horizon"          # simulación (dry-run por defecto)
node scripts/reorganize-series.mjs "media/serie/Log Horizon" --apply  # aplica y guarda manifiesto en data/reorg/
node scripts/organize-movies.mjs                          # simulación de películas
node scripts/organize-movies.mjs --apply                  # aplica (con manifiesto; deshacer: --revert <manifiesto>)
```

Revisa siempre la simulación. Los archivos ambiguos (sin número, sin pista de temporada) se dejan intactos.

### 4. Metadatos

- **Control Center → Metadatos → (serie)**: edita título, sinopsis, géneros, año, estudio y títulos por episodio. Cada guardado queda en
  el historial y se puede restaurar.
- **Importar en lote** (JSON): escribe un borrador y simúlalo antes de aplicar:
  ```bash
  node scripts/episode-metadata.mjs status                    # cobertura por serie
  node scripts/episode-metadata.mjs pending "Log Horizon"     # episodios sin título o sinopsis
  node scripts/episode-metadata.mjs import "Log Horizon" borrador.json        # simulación
  node scripts/episode-metadata.mjs import "Log Horizon" borrador.json --apply
  ```
  El formato del borrador está en `docs/control-center/METADATA-COVERAGE.md`. No pisa datos válidos salvo con `--force`.

### 5. Carátulas

- **Control Center → Artwork Studio** (`/admin/artwork`): elige candidatos generados desde fotogramas, ajusta el encuadre y aprueba
  la carátula. Las aprobadas no se sobrescriben.
- **Subida manual:** copia `poster.jpg` y `backdrop.jpg` en la carpeta de la serie o película y escanea.
- **Candidatos desde la terminal:** `node scripts/artwork-candidates.mjs "Log Horizon"` genera una hoja de contactos para elegir.

### 6. TMDB (opcional)

Con un token en `.env`, **Control Center → Carátulas TMDB** (`/admin/artwork-tmdb`) busca, previsualiza y aplica carátulas en dos pasos.
Las ambiguas se resuelven a mano. Ver [`CONFIGURATION.md`](CONFIGURATION.md#tmdb-opcional).

### 7. Películas

Coloca cada película en `peliculas/Título (Año)/`, edita sus metadatos en `/admin/metadata` y elige la carátula en Artwork Studio.

### 8. Recuperar archivos vacíos

Si un episodio tiene 0 bytes porque una copia se interrumpió, `scripts/recover-empty.mjs` ayuda a reemplazarlo con una copia válida que aportes.
Ver [`control-center/RECOVERY-KAIJU.md`](control-center/RECOVERY-KAIJU.md).

## Verificación final

- `node scripts/library-audit.mjs --strict` sin pendientes.
- En `/admin/library`, cero archivos vacíos y cero huecos inexplicados.
- Reproduce un episodio de cada formato (mp4 y, si lo tienes, mkv) y comprueba que avanza y se puede saltar a otra posición.
