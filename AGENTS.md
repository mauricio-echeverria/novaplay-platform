# AGENTS.md — NovaPlay

Guía para personas y agentes que modifiquen este repositorio. NovaPlay es una POC de streaming **privado y local**
(React + Express). Prioriza simplicidad: no añadas capas, servicios ni dependencias sin una necesidad demostrada.

## 1. Arquitectura

```text
homeflix/
├── backend/    Express + TypeScript (ESM, NodeNext). API REST, escáner de biblioteca, streaming HTTP Range.
├── frontend/   React + Vite + TypeScript + Tailwind 3 + Framer Motion. SPA que solo habla con /api.
└── media/serie/  Biblioteca del usuario (solo lectura para la app; ignorada por git).
```

Flujo: `media/serie/` → **scanner** → **LibraryService** (snapshot en memoria, reemplazo atómico) → **rutas /api** → frontend.
El catálogo se reconstruye desde el disco (sin base de datos para él); el Control Center guarda métricas, sesiones y auditoría en SQLite `data/homeflix.db` (`node:sqlite`, derivado y borrable). Progreso y favoritos viven en `localStorage` del cliente.
En producción un único proceso (`npm start`) sirve la API y `frontend/dist` en un solo puerto.

### Backend (`backend/src`)
| Archivo / carpeta | Responsabilidad |
|---|---|
| `config.ts` | Lee variables de entorno, resuelve `MEDIA_ROOT` respecto a la raíz del proyecto. Sin efectos secundarios. |
| `library/parser.ts` | Funciones puras: nombre de archivo/carpeta → temporada, episodio, título. |
| `library/formats.ts` | Extensión → MIME y si es reproducible nativamente (`playable`). |
| `library/ids.ts` | IDs estables (sha1 truncado de nombres lógicos, normalizados a NFC). |
| `library/scanner.ts` | Recorre el disco (solo lectura) y devuelve series/episodios con rutas absolutas **internas**. |
| `library/metadata/` | `MetadataProvider` (interfaz) + `LocalMetadataProvider` (solo `metadata.json`, saneado de campos). Punto de extensión para TMDB. |
| `library/artwork/` | `ArtworkResolver` (descubre y valida imágenes locales con sharp), `GeneratedArtworkService` (SVG tipográfico), `FrameArtworkService` + `composer.ts` (poster/backdrop/season posters desde fotogramas), `GeneratedStore` (`data/generated-artwork/`, `GENERATOR_VERSION`), `ArtworkService` (fachada; prioridad local > fotogramas > SVG). |
| `media/` | `tools.ts` (localiza FFmpeg/FFprobe; `execFile` sin shell, timeout), `probe.ts`, `frames.ts` (extracción y puntuación de fotogramas), `JobQueue.ts`, `MediaCache.ts`, `MediaProcessing.ts` (probe + miniaturas + artwork en segundo plano, con concurrencia limitada), `titleFont.ts` (Bebas Neue → contornos SVG). |
| `library/library.service.ts` | Snapshot del catálogo, DTOs, refresco concurrente-seguro, escaneo periódico, diff de cambios. |
| `library/types.ts` | **Contrato público (DTOs)**. Jamás incluye rutas absolutas. |
| `streaming/range.ts` | Parser puro de `Range`. `streaming/streamFile.ts`: 200/206/416 con streams. |
| `routes/api.ts` | Rutas REST finas: validan parámetros y delegan en `LibraryService`. |
| `services.ts` | Contenedor del Control Center (`createServices`): logger, db, auth, sessions, streams, metrics, storage, health, analytics, live (SSE), artworkAdmin. Los timers solo arrancan con `start()` (los tests no lo llaman). |
| `persistence/db.ts` | `Db` sobre `node:sqlite` (WAL, migraciones por `user_version`). Tablas: metrics_minute/hour, devices, events, playbacks, audit. |
| `monitoring/` | `MetricsCollector` (un único muestreador compartido; CPU/red por deltas; N/D si no se puede medir), `sources.ts` (parsers puros), `StorageMonitor`, `HealthMonitor` (9 comprobaciones reales), `LiveHub` (SSE, máx. 20 clientes), `libraryAdmin`. |
| `sessions/` | `SessionManager` (device/session/playback, latido 15 s, desconexión 60 s, tiempo visto sin pausas ni saltos), `userAgent`. |
| `library/metadata/MetadataStore.ts` · `monitoring/{integrity,duplicates}.ts` · `backup/AppBackup.ts` | Editor de metadatos con historial; auditoría de integridad (0 bytes, FFprobe, huecos, JSON inválido); duplicados exactos bajo demanda (tamaño → SHA-256 con caché); copia de la aplicación con manifiesto SHA-256 (sin vídeos ni credenciales). Nunca borran ni mueven archivos. |
| `playback/` · `routes/playback.ts` | Motor de reproducción: `planner` (modo), `probeDetail`, `ffmpegArgs`, `encoder` (VideoToolbox verificado / libx264), `PlaybackCache` (atómica, LRU, invalidación), `PlaybackEngine` (cola, dedupe, progreso real, subtítulos WebVTT). Contrato compartido: `contracts/playback.ts`. |
| `streaming/{streamFile,serve,disconnect,StreamStats,StreamIncidents}.ts` | Servir vídeo con Range (200/206/416) tolerando desconexiones en cualquier fase: `streamFile` devuelve un `StreamOutcome` y nunca lanza por cierre del cliente; `serveTracked` cierra el seguimiento una sola vez; `disconnect.ts` separa cancelación normal de error real; `StreamStats` cuenta `aborted` (normales) y `errors` (reales); `StreamIncidents` guarda solo incidencias reales en SQLite (`stream_incidents`). Ver `docs/control-center/STREAMING-RELIABILITY.md`. |
| `monitoring/streamingHealth.ts` | Agregador de `/api/admin/streaming/health` (Control Center → Streaming): solo datos reales de sesiones, StreamStats, MetricsCollector, PlaybackEngine y SQLite; `null` = «N/D». |
| `security/` · `cli/set-password.ts` | scrypt, `AdminAuth` (cookie HttpOnly, CSRF, Origin, rate limit, auditoría), `npm run admin:set-password`. |
| `analytics/` · `logging/` | Agregados SQL sobre eventos reales · Logger JSONL con rotación y redacción. |
| `routes/admin.ts` · `routes/session.ts` · `contracts/admin.ts` | API admin protegida · telemetría pública validada · DTOs compartidos con el frontend (`@contracts/admin`, solo `import type`). |
| `connect/` · `routes/connect.ts` · `contracts/connect.ts` | NovaPlay Connect: emparejamiento QR/código, dispositivos vinculados (`paired_devices`), SSE + POST, comandos validados con ack. Ver `docs/control-center/CONNECT.md`. |
| `app.ts` / `index.ts` | Composición de Express (guard de red local, estáticos, errores) / arranque y apagado. |

### Frontend (`frontend/src`)
| Carpeta | Responsabilidad |
|---|---|
| `pages/` | Una pantalla por ruta (`HomePage`, `SeriesDetailPage`, `PlayerPage`…). Orquestan datos y componentes. |
| `components/` | Piezas visuales reutilizables. `components/player/` contiene el reproductor. |
| `state/` | `LibraryContext` (catálogo + sondeo), `profile.ts` (perfil activo + sincronización con el servidor), `progress.ts` (progreso) y `favorites.ts` (Mi lista): servidor con perfil activo, `localStorage` heredado sin perfiles (nunca se borra). |
| `lib/` | `api.ts` (único punto de red), `spatialNav.ts` (navegación por mando), `focusMemory.ts` (restaurar foco al volver), `rotation.ts` (reglas del destacado), `seriesMeta.ts` (resúmenes reales: temporadas vs especiales, resolución), `ambient.ts` (color ambiental), `device.ts` (modo TV), formato y storage. |
| `types/api.ts` | Espejo del contrato del backend. **Debe mantenerse sincronizado con `backend/src/library/types.ts`.** |

Pruebas del frontend: `frontend/test/*.test.ts` (vitest, entorno node, sin DOM): solo lógica pura (`lib/`, `state/`).

### Sistema de diseño (NovaPlay)
- **Tokens en un solo sitio**: `frontend/tailwind.config.js` (colores `ink-*`, `flix-*`, semánticos `ok/warn/danger`, escala tipográfica
  `micro…hero`, radios `card/pill`, sombras, duraciones `fast/base/slow`, breakpoints `tv` 1700 px / `uhd` 2500 px) y
  `frontend/src/index.css` (variables `--page-x`, `--tabbar-h`, `--ambient`; componentes `.btn-*`, `.chip`, `.lift`, `.press`, `.scrim-*`, `.skeleton`).
  No uses colores/tamaños sueltos si existe un token.
- Violeta NovaPlay (`brand.json` → token `flix`) solo para la acción principal (`btn-brand`) y progreso; el resto en blanco/tinta. Sin fuentes remotas ni CDN (`@fontsource`).
- Marca: `frontend/brand.json` (nombre, eslogan y colores; fuente única), `components/Logo.tsx` (isotipo) y `frontend/public/brand/` (SVG con texto vectorizado). Si cambias el isotipo, regenera favicon e iconos.
- Nunca inventes datos en la UI: sinopsis, géneros, episodios ausentes o recomendaciones solo si existen en el catálogo.
  «Temporadas» excluye la temporada 0 (Especiales); usa `summaryParts()`.
- Animaciones con Framer Motion moderadas; `MotionConfig` reduce el movimiento con `prefers-reduced-motion` y en modo TV.

Preparado para Android TV: el cliente depende solo del contrato REST (`types/api.ts`, `lib/api.ts`, `VITE_API_BASE`).
Una app Android TV nativa debe consumir los mismos endpoints sin cambios en el backend.

## 2. Estándares de desarrollo
- TypeScript `strict` en ambos paquetes; sin `any` implícitos. `npm run typecheck` debe pasar.
- Backend ESM con NodeNext: los imports relativos llevan extensión `.js` (aunque el archivo sea `.ts`).
- Lógica pura y testeable separada de Express (parser, range, scanner). Las rutas no contienen reglas de negocio.
- Toda lógica nueva de backend con riesgo (parsing, rangos, seguridad, escaneo) lleva pruebas en `backend/test/`.
- Mensajes de usuario en español; identificadores de código en inglés.
- Frontend: Tailwind para estilos; Framer Motion para entradas/transiciones (no para cada hover). Evita CSS que requiera navegadores muy recientes (los Smart TV van por detrás).
- Dependencias: añade solo lo imprescindible. Prohibido Docker, bases de datos externas y servicios cloud en esta fase.

## 3. Convenciones de nombres
- Componentes React y sus archivos: `PascalCase.tsx`. Hooks: `useXxx`. Módulos de utilidades: `camelCase.ts`.
- Backend: archivos `camelCase.ts` o `nombre.rol.ts` (`library.service.ts`); tests `*.test.ts` en `backend/test/`.
- DTOs terminan en `Dto`. IDs de API: 12 hex (`/^[a-f0-9]{12}$/`).
- Rutas REST en minúsculas y plural (`/api/series`, `/api/episodes`); recursos anidados solo cuando hay pertenencia real.
- Claves de localStorage con prefijo y versión: `homeflix:<nombre>:v1` (prefijo histórico conservado tras el rebranding a NovaPlay; no lo cambies sin migración).

## 4. Navegación para TV / mando
- Todo elemento interactivo lleva `data-focusable` (botones, enlaces, sliders). `data-autofocus` marca el foco inicial de la pantalla.
- La navegación espacial es global (`lib/spatialNav.ts`); no añadas `onKeyDown` de flechas en componentes salvo en sliders/reproductor, y allí llama a `preventDefault()`.
- Ninguna función puede depender solo del ratón o del hover. Foco visible con la clase `using-keys` (se activa con el teclado).
- Back = `Escape`, `Backspace` (fuera de inputs), `GoBack`, códigos 10009/461. Tamaños en `rem` (el root escala en Full HD/4K).
- `data-focus-key="<clave estable>"` en todo elemento al que se pueda volver (tarjetas `series-<id>`, episodios `ep-<id>`, temporadas…):
  al pulsar Atrás el foco se restaura por esa clave. `data-row` agrupa un carrusel (recuerda su último foco; si no, va a la pestaña `aria-selected`).
  `data-scroll-top` hace que enfocar dentro de esa zona suba al inicio de la página. `data-focus-owner` marca superficies que gestionan su propio foco (reproductor).
- El destacado rota sin recrear sus botones: la rotación nunca mueve el foco y se pausa al interactuar.
- Modo TV: clase `tv` en `<html>` (UA de TV o `?tv`), márgenes seguros y animaciones reducidas. No hay hover en TV: todo debe verse con foco.

## 5. Lineamientos de seguridad
- **Nunca** exponer rutas absolutas del sistema de archivos en respuestas, errores ni logs de cliente. El cliente solo conoce IDs.
- Las rutas de archivo salen **únicamente** del catálogo escaneado (ID → ruta interna). No aceptes rutas ni nombres de archivo del cliente.
- Validar todo ID con `ID_PATTERN`. El streaming re-verifica con `realpath` que el archivo sigue dentro de `MEDIA_ROOT` (`isInside`).
- No se siguen enlaces simbólicos al escanear (ni para vídeos ni para imágenes). Las imágenes se validan por firma binaria (JPEG/PNG/WebP) y tamaño.
- IDs de episodio = f(serie, temporada, número): **no dependen de la ruta**. Los IDs antiguos se resuelven con los manifiestos `data/reorg/*.json` (`/api/library/aliases`); el frontend migra el progreso de localStorage.
- Las rutas de carátulas también salen solo del catálogo; el servidor re-verifica con `realpath` que están dentro de `MEDIA_ROOT` (locales) o de `data/generated-artwork/` (generadas). Los SVG generados se sirven con CSP restrictiva y nunca se escribe en `media/`.
- Solo clientes de red local/loopback (`localNetworkOnly` en `app.ts`). No confiar en `X-Forwarded-For`. No añadir túneles, port forwarding ni exposición a Internet.
- La reproducción no pide login (la red doméstica es el límite de confianza); **`/api/admin/*` siempre exige sesión**: no añadas un endpoint admin sin `auth.require`, ni uses `X-Forwarded-For`, ni credenciales por defecto, ni registres contraseñas/tokens. Los POST admin exigen CSRF y las acciones destructivas `confirm:true`. Si algún día se expone fuera de la LAN, añadir TLS **antes**.
- No añadir CORS abierto, ni `eval`/HTML dinámico sin sanear. Los metadatos (`metadata.json`) se validan y se limitan en tamaño.

## 6. Restricciones sobre archivos multimedia
- La aplicación es de **solo lectura** sobre `media/`: jamás modificar, mover, renombrar ni borrar vídeos ni imágenes del usuario. **Única excepción**: `metadata.json` y `episodes.json` de cada serie, que solo escribe el editor del Control Center (`library/metadata/MetadataStore.ts`) con validación, escritura atómica y copia previa en `data/metadata-history/` (restaurable). Nunca en `data/` para otra cosa que no sea derivado.
- No generar, descargar ni commitear medios (ni "de ejemplo"). Las pruebas crean archivos temporales en `os.tmpdir()` y los eliminan.
- `data/` (`generated-artwork/`, `thumbnails/`, `media-info/`, `reorg/`) es derivado y está en `.gitignore`; el backend escribe ahí y **en `media/` solo `metadata.json`/`episodes.json` (editor de metadatos)**. Es seguro borrarlo (se regenera; `reorg/` solo pierde la migración de IDs antiguos).
- FFmpeg/FFprobe: sin shell (`execFile`/`spawn` con argumentos separados) y con timeout. El único uso que **recodifica** es el motor de reproducción, siempre hacia `data/playback-cache/` y bajo demanda (nunca masivo, nunca sobre `media/`). Si no están instalados la app degrada (sin miniaturas/probe/adaptación) y no falla. Instalación: `brew install ffmpeg`.
- Los trabajos multimedia nunca bloquean el arranque, el catálogo ni el streaming. Cambiar el algoritmo de generación ⇒ subir `GENERATOR_VERSION` / `THUMB_VERSION` / `PROBE_VERSION`.
- Estándar de carpetas: `Serie/{poster.jpg,backdrop.jpg,logo.png,metadata.json,Season NN/{season-poster.jpg,SxxEyy.ext},Specials/S00E01.ext}`. El escáner es de solo lectura: ante conflictos informa (`/api/library/issues`), no corrige.
- `scripts/reorganize-series.mjs` es el **único** script de normalización (genérico, idempotente; no crear uno por serie). Operación explícita: simulación por defecto, `--apply` solo con permiso del usuario; no forma parte del servidor. Películas/OVAs → `Specials/`. El manifiesto de `data/reorg/` lleva `fromId` y el cliente migra el progreso una sola vez por operación (solo el guardado antes de `appliedAt`).
- Control Center: datos **reales** (N/D con motivo, nunca valores inventados), SO vs proceso NovaPlay siempre separados, sin CDN ni librerías de gráficos externas, UI en chunks diferidos. `/api/health` no cambia. Los trabajos pesados ceden ante la reproducción (gate en `JobQueue`). Los DTO viven en `backend/src/contracts/admin.ts`.
- Artwork: el motor 2 (`library/artwork/smart.ts`) es heurístico y local (sin OpenCV ni IA en la nube; justificado en el código). Las elecciones del admin se fijan en `data/` con historial (5 por tipo) y nunca se presentan como arte oficial. No subir `GENERATOR_VERSION` sin necesidad: regenera todas las series.
- `.claude/skills/` (solo de este proyecto): `media-compatibility` (evaluar compatibilidad y motor de reproducción), `novaplay-operations` (diagnóstico del servidor en marcha), `series-onboarding` (flujo central), `series-organization` (estructura, nombres, manifiesto, `--revert`), `series-metadata` (`metadata.json` y `episodes.json`) y `series-artwork` (carátulas). Son procedimientos para Claude Code, **distintos** del Artwork Service; la app no depende de ellas. Las skills antiguas de GitHub ya fueron migradas; no crear configuración de GitHub (el proyecto es local, sin remoto).
- Metadatos: `metadata.json` por serie (contrato `SeriesMetadata`: `title`, `originalTitle`, `alternativeTitles`, `description` en español de 60–100 palabras, `year`, `genres`, `language`, `studio`, `contentRating`, `type`, `status`, `sources`). Se investigan una vez y se guardan en local; **nunca** conteos de episodios/temporadas ni llamadas a APIs externas desde NovaPlay. Por episodio: `episodes.json` junto a `metadata.json` (claves `SxxEyy`, campos opcionales `title`, `titleOrigin`, `originalTitle`, `description`, `airDate`; solo datos verificados, nunca inventados; leído por `LocalMetadataProvider.loadEpisodes` con caché y saneado). Se gestiona con `node scripts/episode-metadata.mjs status|pending|import|report` (incremental, idempotente, progreso en `data/episode-metadata-progress.json`). Búsqueda local de episodios: `GET /api/search/episodes?q=`. Mantener `frontend/src/types/api.ts` sincronizado con `backend/src/library/types.ts`. `node scripts/library-audit.mjs` (solo lectura) revisa estructura, metadatos e imágenes.
- Si cambias el contrato de metadatos, actualiza `types.ts` del backend, `metadata/local.ts` (saneado + prueba en `scanner.test.ts`), el DTO y `frontend/src/types/api.ts` en el mismo cambio.
- Los medios están excluidos por `.gitignore` (`media/serie/*` salvo `.gitkeep` y extensiones de vídeo).
- Streaming siempre con `fs.createReadStream` + `pipeline`; nunca `readFile` de un vídeo. Responder 206/416 correctamente.
- Motor de reproducción (`backend/src/playback/`): decide con las capacidades REALES del cliente + FFprobe (no extensión ni User-Agent): Direct Play → Remux → Audio → Vídeo. Una variante solo se publica tras escritura atómica y verificación de duración; las protegidas (en reproducción) no se expulsan; `planner.ts` es puro y está probado. `/api/stream/:id` (original, Range) no cambia. Cambiar cómo se generan variantes ⇒ subir `ENGINE_VERSION`. No añadir HLS/hls.js sin una necesidad demostrada.
- El catálogo se construye solo con archivos reales. Prohibido hardcodear series o episodios de muestra.

## 7. Reglas para futuras modificaciones
1. Antes de terminar: `npm run typecheck && npm test && npm run build`.
2. Si cambias un DTO, actualiza `backend/src/library/types.ts` **y** `frontend/src/types/api.ts` en el mismo cambio.
3. Para metadatos externos (TMDB): implementa `MetadataProvider`, con caché en disco y degradación a local si no hay red. No llames a APIs externas desde el frontend.
4. Para Google Drive o Android TV: es trabajo de una fase nueva; no mezclarlo con arreglos.
5. No declares una funcionalidad como validada si no la ejecutaste (navegador/TV reales o prueba automatizada).
6. No hagas commits ni push sin que el usuario lo pida.


## Perfiles (Fase 5)
- Backend: `profiles/ProfileService.ts`, `routes/profiles.ts`, contrato `contracts/profile.ts`, migración #2 en `persistence/db.ts`. Frontend: `state/profile.ts`, `lib/profileAuth.ts`, `components/profiles/*`, `pages/ProfilePage.tsx`, `admin/pages/Profiles.tsx`.
- Nunca aceptar un `profileId` suelto: solo el token (`X-NovaPlay-Profile` o `profileToken` en *beacons*). Nunca registrar PIN ni tokens. Un perfil no es una persona autenticada; sin PIN lo elige cualquiera de la red.
- Las reglas de conflicto están en `ProfileService.recordProgress` y `docs/control-center/PROFILES.md`; no introducir «gana la posición más alta».

## Películas (Fase 7)
- `media/peliculas/` es solo lectura para la app; solo `scripts/organize-movies.mjs` reorganiza (dry-run, `--apply`, SHA-256, manifiesto `data/reorg/movies-*.json`, `--revert`).
- Película = entidad propia (`/api/movies`), reutiliza el pipeline como S01E01 interno; no crear segundo reproductor ni segunda base de datos. Alternativas: nunca elegir por tamaño.
- Skill: `.claude/skills/movie-onboarding/`.

## Instalación y onboarding (2026-12-20)
- Requisitos: **Node ≥ 22.13** (el backend usa `node:sqlite`; con Node 20 no arranca) y FFmpeg/FFprobe recomendados. `engines` en `package.json` lo refleja.
- Instalación nueva: `./setup.sh` (idempotente, sin software global ni permisos de administrador, usa `npm ci` con el lockfile, nunca sobrescribe `.env`, `media/` ni `data/`) y luego `./start.sh`. Guía: `docs/INSTALLATION.md`; variables: `docs/CONFIGURATION.md`; bibliotecas: `docs/LIBRARY-ONBOARDING.md`.
- Asistente de primera instalación: solo con base vacía (sin perfiles ni catálogo). `GET /api/setup/status`; `POST /api/setup/admin` solo desde loopback y una sola vez. Una instalación existente nunca lo activa.
- Pruebas de instalación: en un clon limpio fuera del proyecto, con `DATA_DIR`/`MEDIA_ROOT` propios y medios sintéticos. Skill `novaplay-installation`.
- Scripts de Android (`scripts/tv-*.sh`): rutas de Java y Android SDK detectadas o sobrescribibles; `tv-discover.sh` usa `dns-sd` (solo macOS).

## Concurrencia entre sesiones (regla permanente)
- Pueden trabajar varias sesiones de Claude a la vez sobre este proyecto (sin Git no hay historial). Antes de editar un archivo compartido, léelo de nuevo: si cambió en disco desde tu última lectura (fecha de modificación o contenido), **no lo sobrescribas**; intégrate sobre lo que hay.
- Un archivo de código con 0 bytes o truncado es señal de conflicto: no lo reconstruyas sin comprobar antes si otra sesión ya lo recuperó (tamaño, fecha, `data/code-backups/`, `frontend/dist`/source maps, historial de VS Code).
- Antes de cambios importantes en archivos críticos crea un respaldo: `tar czf data/code-backups/src-AAAAMMDD-HHMM.tgz backend/src frontend/src backend/test frontend/test`.
- Si detectas un conflicto, detén las modificaciones sobre ese archivo, regístralo en `docs/control-center/progress.json` (clave `conflicts`) y avisa al usuario.
- Un único responsable de `npm run build` y de activar/reiniciar el servidor del puerto 3000: el usuario (o la sesión que él designe explícitamente). Las demás sesiones validan con `typecheck`/`test` o construyen a otro directorio.
- No inicializar Git ni usar GitHub.

## NovaPlay TV (Android TV / Google TV)
- Código Android solo en `android-tv/` (no mezclarlo con `frontend/`). Sin dependencias de runtime nuevas, sin Firebase/cloud/frameworks híbridos, sin segundo reproductor/backend/SQLite.
- Seguridad: URLs solo de red local (`UrlPolicy`), navegación restringida (`NavPolicy`), SSL inválido nunca aceptado, sin puente JS nativo, sin guardar tokens/PIN, permisos mínimos, depuración WebView solo en builds debuggable, firma release fuera del código (`keystore.properties`/variables de entorno).
- El servidor identifica la APK por el sufijo `NovaPlayTV/<versión>` del User-Agent y `/api/health` devuelve `app: "novaplay"`; mantener compatibilidad con servidores sin ese campo.
- Instalar en el televisor solo con autorización explícita (`scripts/tv-install.sh <serial> --yes`); no tocar otras apps ni activar ADB por el usuario. Skill: `.claude/skills/novaplay-tv/`; doc: `docs/control-center/NOVAPLAY-TV.md`.

### Procedimiento ADB aprendido con el Chromecast (2026-12-16)
- El usuario activa Opciones de desarrollador → Depuración inalámbrica → «Vincular con código» y te da el **código de 6 dígitos** (no lo guardes en archivos ni docs). Si no da el puerto, se obtiene **por mDNS sin enviar nada**: `dns-sd -B _adb-tls-pairing._tcp local` → `dns-sd -L <instancia> _adb-tls-pairing._tcp local` (puerto) → `dns-sd -G v4 <host>.local` (IP; comprueba que es el Chromecast, 192.168.1.13 la última vez).
- Emparejar: `echo CÓDIGO | adb pair IP:PUERTO_VINCULACIÓN`. El puerto de **conexión** es otro: `adb mdns services` (`_adb-tls-connect._tcp`); luego `adb connect IP:PUERTO_CONEXIÓN`. Ambos puertos cambian en cada sesión de depuración.
- Antes de instalar confirma que el equipo está libre (`dumpsys audio`/`media_session`; solo lectura) y usa `scripts/tv-install.sh <serial> --yes` (solo `com.novaplay.tv`, `install -r` conserva datos). No abrir la app en la TV ni cambiar ajustes sin que se pida.
- Apagar la depuración solo si el usuario lo pide: `adb -s <serial> shell settings put global adb_wifi_enabled 0` (verificado: el servicio mDNS desaparece). Después `adb disconnect` y `adb kill-server` (el daemon lo arrancas tú).
- Trampas de shell en zsh: no guardes `adb -s X` en una variable (usa una función `a(){ adb -s X "$@"; }`); en macOS `sed -i ''`. `am start` de actividades no exportadas (Settings) da SecurityException: es correcto.
- Pruebas sin televisor: emulador `novaplay_tv` (ver skill `novaplay-tv`) contra un servidor **aislado**; el NSD del emulador sí ve el mDNS real de la LAN, así que no pulses el servidor de producción en el selector (registraría un dispositivo).

## Streaming Reliability (2026-12-18)
- Un cliente que corta la conexión es **normal**: se cuenta (`aborted`) pero no es error ni incidencia. Nunca se «arregla» ocultando mensajes: `streamFile` comprueba que la respuesta siga viva entre fases, posee el descriptor con `FileHandle` y devuelve un resultado; el middleware global (`app.ts`) clasifica con `streaming/disconnect.ts`.
- Todo seguimiento de petición se cierra con `track.end(outcome)`; no registrar `res.once('close')` tras un `await` (puede haberse emitido ya). `acquire/release` de la caché de variantes siempre en `try/finally`.
- Trabajos FFmpeg: se cancelan **solo por falta de interés** (nadie sondea `/playback`: 60 s en cola, 120 s en ejecución); otro consumidor que sondee los mantiene. Un trabajo cancelado no queda `failed`.
- Reproductor: recuperación en `frontend/src/lib/recovery.ts` (3 reintentos, posición/pistas conservadas, sin bucles). Al desmontar el `<video>` se aborta la descarga (`attachVideo`). El middleware de escritura de `routes/profiles.ts` está acotado a `/profile*`: no volver a montar límites globales en un router de raíz.
- Streaming Health nunca muestra datos simulados. Migración SQLite #4 (aditiva). Antes de tocar estos archivos: respaldo del código (regla de concurrencia) y validar en servidor aislado con corte de red real (proxy TCP) + Chrome; la TV física solo se da por validada con una prueba real.

## Online Artwork Integration — TMDB (2026-12-18)
- Proveedor en `backend/src/library/artwork/tmdb/` (`TmdbClient`, `matching`, `TmdbService`); rutas `/api/admin/artwork/tmdb/*` y `/api/admin/artwork/:id/tmdb/*`; UI `frontend/src/admin/pages/TmdbPanel.tsx` y `TmdbBulk.tsx`.
- `TMDB_READ_ACCESS_TOKEN` solo en `.env`/entorno del servidor: no se registra, no va al frontend, no entra en copias ni en `data/`. Es el único acceso a Internet permitido y solo para descargar imágenes; la app sirve siempre archivos locales.
- Prioridad: manual aprobada/bloqueada > TMDB aprobada > local válida > fotogramas. Sin sobrescribir bloqueadas sin `force` explícito del usuario; sin reemplazos en el escaneo; el historial permite restaurar; `media/` solo lectura.
- Coincidencia ambigua = nunca automática. Actualización masiva de todo el catálogo solo tras aprobar el piloto (11eyes, Akikan, Amagi Brilliant Park, Another, Ansatsu Kyoushitsu, Aoki Hagane no Arpeggio).
- Detalle: `docs/control-center/TMDB-ARTWORK.md`.

## Cinema Experience
Smart Skip nunca inventa: sin tramo repetido no hay intervalo; las detecciones son pendientes hasta que un administrador las aprueba; el análisis es de fondo, de baja prioridad y cede ante reproducciones. Modo Ambiente por dispositivo, nunca en reproducción/QR. Ver `docs/control-center/CINEMA-EXPERIENCE.md`.
