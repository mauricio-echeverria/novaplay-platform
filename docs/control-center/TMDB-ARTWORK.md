# NovaPlay — Integración de carátulas con TMDB

Estado: implementada y validada con un servidor TMDB simulado (2026-12-18). **El piloto con imágenes reales está pendiente de que el
usuario defina `TMDB_READ_ACCESS_TOKEN`** (ver «Configuración»). Nada se ha descargado de TMDB real ni se ha tocado el catálogo real.

## Qué hace
- Proveedor oficial TMDB (API v3, *API Read Access Token*) para **poster 2:3, backdrop 16:9, logo transparente y posters de temporada**.
- Las imágenes se **descargan una vez** (original, validadas) a `data/generated-artwork/<id>/` y desde ahí se sirven. La app y los reproductores
  **nunca** contactan con TMDB: el navegador solo habla con NovaPlay (las miniaturas del Studio las sirve un proxy local con caché en `data/tmdb/preview/`).
  Si TMDB cae o se quita el token, todo sigue igual (probado: servidor TMDB apagado + reinicio del servidor).
- `media/` no se toca. Una imagen TMDB aprobada **pasa por delante** de la local sin modificarla; «Quitar TMDB» vuelve a la anterior.

## Prioridad (alto → bajo)
1. Imagen **manual aprobada o bloqueada** (`approved`/`locked` de una elección manual): no se reemplaza sin confirmación explícita (`force`).
2. Imagen **TMDB descargada y aprobada** (`origin.kind = 'tmdb'`, `approved: true`).
3. Imagen **local válida** de `media/`.
4. Imagen **generada con fotogramas** (último recurso) y, si no hay nada, SVG tipográfico.
El escaneo normal nunca reemplaza nada; el generador de fotogramas trata `tmdb` como fijada (como `admin-selected`).
Una imagen TMDB no se rehace con fotogramas: hay que quitarla antes (`Regenerar`/`Recomponer`/candidatos devuelven 409 `TMDB_ARTWORK`).

## Configuración
1. Crea una cuenta en themoviedb.org → Ajustes → API → copia el **API Read Access Token** (el largo, `eyJ…`).
2. En `.env` (no versionado): `TMDB_READ_ACCESS_TOKEN=<token>` y reinicia el servidor (**lo hace el usuario**; no con reproducciones activas).
3. El token solo lo lee el servidor: no se registra, no viaja al navegador (`/artwork/tmdb/status` solo dice `configured`), no entra en copias
   (`effective-config.json` lo omite) ni en `data/`. Sin token, la sección muestra «no configurado» y todo funciona como antes.
4. Variables de prueba: `TMDB_API_BASE` y `TMDB_IMAGE_BASE` (solo para apuntar a un servidor simulado).

## Coincidencias
- Búsqueda por título original, título, alternativos y nombre de carpeta, con año (y también sin año por si el local está mal) y tipo (serie/película).
  Idiomas: la búsqueda va en `en-US` y se completa con los títulos alternativos de TMDB (japonés/inglés/español).
- Puntuación explicable (título exacto 70, año 25…). **Solo se considera «segura» si la mejor ≥ 50 y supera a la segunda por ≥ 15**; sin año local y
  con otro título igual dentro de 10 puntos → ambigua. **Una coincidencia ambigua nunca se elige sola**: se resuelve a mano en el Studio.
- La coincidencia elegida (manual o segura-confirmada) se guarda en `data/tmdb/matches.json`: no se vuelve a buscar.
- Remakes: el año decide (p. ej. *Another* 2012 vs 2005, probado). Temporadas: los posters de temporada solo se ofrecen si el nº de temporadas coincide con TMDB.

## Descarga y validación
Formato JPEG/PNG/WebP real (se decodifica), tamaño ≤ 25 MB, no uniforme, proporción (poster 0,60–0,72; backdrop 1,70–1,85), resolución mínima
(poster 500 px de ancho, backdrop 1280, logo 200) y logo **PNG con transparencia**. Se guarda en JPEG q90 con tope 2000×3000 (poster) y 3840×2160
(backdrop: cubre 4K). Preferencias de la selección automática: idioma pedido → votos → resolución; backdrops sin texto primero.
No se puede detectar automáticamente una marca de agua, un disco de DVD o una caja completa: por eso la **masiva solo propone y tú revisas**,
y el Studio muestra la imagen antes de aplicar. Procedencia en `meta.json › origin[poster|backdrop|logo|season-NN].provider`:
`tmdbId`, `mediaType`, `filePath`, `language`, resolución original, fecha de descarga; más `sha256` de lo guardado. Historial (5 por tipo) para restaurar.

## Artwork Studio (`/admin/artwork/<id>`)
Panel «Imágenes en línea · TMDB»: buscar (título, año, tipo), ver candidatos puntuados, **corregir la coincidencia**, filtrar por idioma
(es/en/ja/sin texto), cuadrícula de posters/backdrops/logos/temporadas con resolución y votos, **comparar actual vs candidata**, descargar y aplicar,
aprobar/bloquear, quitar TMDB y restaurar versiones (historial). `/admin/artwork-tmdb`: **actualización masiva** en dos pasos
(previsualizar sin escribir → aplicar solo lo seguro y no protegido), concurrencia limitada (búsquedas 2, descargas 2) y límite de ritmo del cliente
(8 peticiones/s, reintento con `Retry-After`).

## API (admin, con CSRF y `confirm:true` en lo que escribe)
`GET artwork/tmdb/status` · `POST artwork/tmdb/bulk/{preview|apply|cancel}` · `GET artwork/tmdb/bulk` ·
`GET artwork/:id/tmdb/{search|match|images|seasons|preview}` · `POST|DELETE artwork/:id/tmdb/match` · `POST artwork/:id/tmdb/{apply|release}`.

## Atribución exigida por TMDB
> Este producto usa la API de TMDB pero no está avalado ni certificado por TMDB.

Se muestra en el Studio y en la actualización masiva. El **logo oficial** debe descargarse de
<https://www.themoviedb.org/about/logos-attribution> (no se pudo obtener desde este entorno ni se ha fabricado uno) y colocarse en
`frontend/public/tmdb-logo.svg`; el Studio lo muestra automáticamente si existe. Las imágenes y metadatos pertenecen a sus titulares; uso personal
y no comercial. Respeta los términos de TMDB: no revender ni redistribuir las imágenes.

## Qué NO está hecho
- **Miniaturas de episodios (stills) de TMDB**: no implementadas (las miniaturas siguen saliendo de los vídeos).
- **Piloto real** (11eyes, Akikan, Amagi Brilliant Park, Another, Ansatsu Kyoushitsu, Aoki Hagane no Arpeggio) y **catálogo completo**: requieren el token y tu visto bueno.
- Los metadatos de texto de TMDB (sinopsis, géneros) **no** se importan: no se sobrescribe `metadata.json` sin autorización.
- Detección automática de marcas de agua / discos de DVD (revisión visual obligatoria).

## Validación (2026-12-18)
Backend 26 archivos / 329 pruebas (18 nuevas en `backend/test/tmdb.test.ts`), frontend 14 / 89, typecheck 0 errores, compilación a directorios alternos OK.
Servidor aislado con TMDB simulado: preview + apply de 6 títulos (18 imágenes), persistencia tras reinicio, servicio con el TMDB apagado, originales de
`media/` con el mismo SHA-256, bloqueadas intactas, token ausente de `data/`. Capturas en `docs/control-center/screens-tmdb` (archivadas fuera del repositorio en `data/cleanup-backups/20261220/eliminados-imagenes-y-android.tgz`) (las imágenes «después»
son **sintéticas**, sirven solo para comprobar la interfaz; el «antes» son las carátulas reales actuales).

## Estado del catálogo (2026-12-18)
- Piloto (6 series) aprobado y aplicado; después catálogo completo: **83 series y 11 películas en `tmdb`** (91 aplicadas, 0 errores).
- Pendientes a mano (ambiguas, no se autoseleccionan): (ninguna).
- Campione! y Magikano: póster y fondo aplicados, sin logo (TMDB no tiene uno válido).
- Se aplicó sobre una copia aislada (token real, medios simulados con solo metadatos) y se copiaron las carpetas de `data/generated-artwork/` y `data/tmdb/matches.json` al servidor real. Respaldos: `data/artwork-backups/artwork-20261218-pilot-pre-apply.tgz` y `artwork-20261218-fullcatalog-pre-apply.tgz`. Capturas del piloto: `docs/control-center/screens-tmdb-pilot` (archivadas fuera del repositorio en `data/cleanup-backups/20261220/eliminados-imagenes-y-android.tgz`).
- Arakawa Under the Bridge: resuelta a mano el 2026-12-18 con la entrada de 2010 (id 35423); la de 2011 es la segunda temporada ("x Bridge"). Respaldo previo: `artwork-20261218-arakawa-pre.tgz`.
- Green Green (id 21897, anime de Studio Matrix) y Great Teacher Onizuka (id 43017, 1999) resueltas a mano el 2026-12-18; ahora las 83 series están en `tmdb`. Daybreakers (película nueva) también. Pendientes: 4 películas Pokémon ambiguas.
- Películas Pokémon (Héroes Pokémon: Latios y Latias, Jirachi y los deseos, Mewtwo regresa, Zoroark) resueltas a mano el 2026-12-18 (ids TMDB 33875, 36218, 36897, 50087); se descartaron pósters con sello DVD/distribuidora y se eligieron carteles limpios. **Sin ambiguas pendientes**: 83 series y 16 películas en `tmdb`.
- 2026-12-19: incorporadas Aa Megami-sama I/II, Accel World, Air Gear y Angel Beats! (descargas de Google Drive en `~/Downloads`). Carátulas TMDB aplicadas (la serie II usa el póster de la temporada 2 de TMDB id 912, que TMDB trata como una sola serie con dos temporadas). 88 series en `tmdb`.
- 2026-12-19: `Aa Megami-sama I` y `II` fusionadas en una sola serie `Aa Megami-sama` (Temporada 1 y 2, 50 episodios, SHA-256 verificado; manifiesto `data/reorg/Aa_Megami-sama-fusion-20261219.json`). Nuevo ID `5fd0368926b2`, TMDB 912 con pósters por temporada. El escaneo eliminó solas las carpetas de arte huérfanas de los IDs antiguos (`57abae2c5a65`, `55d3b2b4643a`); su contenido TMDB es reproducible. 87 series.
- 2026-12-19: incorporada Sekaiichi Hatsukoi (I y II fusionadas en una serie con Temporada 1, Temporada 2 y 8 especiales; manifiesto `data/reorg/Sekaiichi_Hatsukoi-fusion-20261219.json`; TMDB 42554 con pósters por temporada). Junjou Romantica: los zips de `~/Downloads` eran duplicados de la biblioteca (mismo tamaño en bytes), no se extrajeron. 88 series.
