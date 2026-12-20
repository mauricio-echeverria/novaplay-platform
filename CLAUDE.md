# CLAUDE.md — NovaPlay (antes HomeFlix)

Streaming **privado y local** (React + Express + FFmpeg). Las reglas completas del proyecto están en **[AGENTS.md](AGENTS.md)**; léelas antes de modificar nada. Resumen:

- **Solo lectura sobre `media/`**: nunca modificar vídeos; solo la reorganización explícita con `scripts/reorganize-series.mjs` (dry-run por defecto, `--apply` con autorización, SHA-256 antes/después, manifiesto en `data/reorg/`, `--revert`).
- Todo funciona **sin Internet**: sin CDN, sin APIs externas en backend/frontend para reproducir o mostrar contenido. Única excepción sancionada: **TMDB, solo para descargar carátulas una vez** (opcional, `TMDB_READ_ACCESS_TOKEN`); lo descargado vive en `data/` y se sirve en local. Los metadatos se investigan una vez y se guardan en `metadata.json`.
- Proyecto local: **sin Git remoto, sin GitHub, sin commits ni push** salvo petición expresa.
- Antes de terminar: `npm run typecheck && npm test && npm run build`.

## Skills del proyecto (`.claude/skills/`)
| Skill | Cuándo |
|---|---|
| `series-onboarding` | Series nuevas en `media/serie/`: flujo completo (organizar → metadatos → carátulas → validar). Empieza aquí. |
| `series-organization` | Estructura de carpetas, nombres `SxxEyy`, especiales, manifiesto, reversión. |
| `series-metadata` | `metadata.json` (serie) y `episodes.json` (títulos/sinopsis/fechas por episodio, `scripts/episode-metadata.mjs`). |
| `series-artwork` | Poster/backdrop locales, revisión de carátulas generadas y Artwork Manager (candidatos, encuadre manual). |
| `media-compatibility` | Series con MKV/AVI/HEVC/AV1/AC3, episodios que no reproducen, pistas de audio/subtítulos, archivos vacíos, caché de reproducción (`library-audit --compat`, `recover-empty`). |
| `movie-onboarding` | Películas nuevas en `media/peliculas/` (`scripts/organize-movies.mjs`, metadatos, carátulas, validación). |
| `novaplay-validation` | Validar cambios: typecheck/tests/build, Range, motor de reproducción, seguridad del panel, integridad de originales, capturas, informe PASS/PARTIAL/FAIL. |
| `novaplay-connect` | Vinculación QR, destino de reproducción y control remoto celular → televisor (SSE + POST). |
| `novaplay-profiles` | Perfiles, sincronización entre dispositivos, migración de localStorage, conflictos de progreso, copias/restauración de perfiles. |
| `novaplay-operations` | Diagnosticar el servidor en marcha: sesiones, recursos, errores de reproducción, trabajos FFmpeg, salud (Control Center `/admin`). |
| `novaplay-streaming-reliability` | Errores `ERR_STREAM_UNABLE_TO_PIPE` / `request aborted` / `ECONNABORTED` / «Error de reproducción», cortes de reproducción, reconexión del reproductor, cancelación de trabajos FFmpeg y Streaming Health (`/admin/streaming`). |
| `novaplay-installation` | Instalación en un equipo nuevo (macOS/Ubuntu): requisitos (Node 22.13+, FFmpeg), `setup.sh`, prueba desde clon limpio, asistente de primera instalación y onboarding de biblioteca con o sin Claude. Documentación: `docs/INSTALLATION.md`, `docs/LIBRARY-ONBOARDING.md`, `docs/CONFIGURATION.md`. |

Control Center en `/admin` (acceso: `npm run admin:set-password`, sin contraseña por defecto; nunca guardes ni imprimas credenciales). Pruebas: levanta una copia en otro puerto con `DATA_DIR`, no mates el servidor del usuario.

Instalación: `./setup.sh` (idempotente; crea `.env` solo si falta y nunca toca `media/` ni `data/`) y luego `./start.sh`. Requiere **Node ≥ 22.13** (`node:sqlite`). El asistente de primera instalación solo aparece con base y biblioteca vacías; sus endpoints `/api/setup/*` crean el acceso admin solo desde el propio equipo.

Auditoría rápida (solo lectura): `node scripts/library-audit.mjs`.

Estado del plan y reanudación: `docs/control-center/progress.json`; auditoría en `docs/control-center/AUDIT-2026-12.md`; futuro en `docs/control-center/ROADMAP.md`.

Herramientas de biblioteca: `scripts/episode-metadata.mjs` (enriquecimiento incremental), `scripts/recover-empty.mjs` (reemplazar archivos vacíos con copias que aportes), `scripts/backup-restore.mjs` (verificar/restaurar copias de la aplicación). El editor del Control Center escribe solo `metadata.json`/`episodes.json` (con historial en `data/metadata-history/`).

Perfiles y sincronización (Fase 5): [`docs/control-center/PROFILES.md`](docs/control-center/PROFILES.md). El token de perfil no es credencial de administrador; nunca imprimas PIN ni tokens.

Fase 6 (Discovery & Artwork): cierre y mediciones en `docs/control-center/PHASE6-CLOSURE.md`; checklist para el Hisense en `docs/control-center/SMARTTV-CHECKLIST.md`. Reglas permanentes: las carátulas existentes no se regeneran por refresh/versión/título (solo si faltan o `force`); `contentType` en `metadata.json` decide anime/TV (el idioma no); el PIN se gestiona con el diálogo de teclado numérico (nunca `window.prompt`).

Fase 7 (Cinema Edition): películas independientes en `media/peliculas/` (`MOVIES_ROOT`), API `/api/movies`, rutas `/movies`; organización solo con `scripts/organize-movies.mjs` (dry-run por defecto). `FRONTEND_DIST` permite servir un frontend alternativo en pruebas.

NovaPlay Connect (vinculación por QR + control remoto desde el celular): diseño, seguridad y limitaciones en [`docs/control-center/CONNECT.md`](docs/control-center/CONNECT.md). SSE + POST (sin WebSocket); los tokens de dispositivo/ticket/QR nunca se imprimen ni se registran; pruebas con servidor aislado (`DATA_DIR` + otro puerto).

TV real (2026-12-16): el cliente es un Chromecast HD (Google TV, WebView Chromium 159), no un navegador Hisense. Informe: `docs/control-center/TV-DISCOVERY.md`; POC de APK: `docs/control-center/TV-APK-POC.md`; diagnóstico en el TV: `scripts/tv-diag-server.mjs` (puerto 3140, temporal, se apaga solo).

Streaming Reliability & Health (2026-12-18): causas raíz, soluciones, pruebas y mediciones en [`docs/control-center/STREAMING-RELIABILITY.md`](docs/control-center/STREAMING-RELIABILITY.md). Cancelación del cliente = normal (contador), error real = incidencia (SQLite `stream_incidents`); reproductor con 3 reintentos y posición conservada; sección `/admin/streaming`. TV física **no validada** en esta fase. Activar en producción requiere `npm run build` + reinicio del 3000 por el usuario (migración SQLite #4 automática; respaldo en `data/backups/homeflix-pre-streaming-health-20261218.db`).

## Concurrencia entre sesiones (regla permanente)
- Pueden trabajar varias sesiones de Claude a la vez sobre este proyecto (sin Git no hay historial). Antes de editar un archivo compartido, léelo de nuevo: si cambió en disco desde tu última lectura (fecha de modificación o contenido), **no lo sobrescribas**; intégrate sobre lo que hay.
- Un archivo de código con 0 bytes o truncado es señal de conflicto: no lo reconstruyas sin comprobar antes si otra sesión ya lo recuperó (tamaño, fecha, `data/code-backups/`, `frontend/dist`/source maps, historial de VS Code).
- Antes de cambios importantes en archivos críticos crea un respaldo: `tar czf data/code-backups/src-AAAAMMDD-HHMM.tgz backend/src frontend/src backend/test frontend/test`.
- Si detectas un conflicto, detén las modificaciones sobre ese archivo, regístralo en `docs/control-center/progress.json` (clave `conflicts`) y avisa al usuario.
- Un único responsable de `npm run build` y de activar/reiniciar el servidor del puerto 3000: el usuario (o la sesión que él designe explícitamente). Las demás sesiones validan con `typecheck`/`test` o construyen a otro directorio.
- No inicializar Git ni usar GitHub.

## NovaPlay TV (APK Android TV / Google TV)
Módulo independiente `android-tv/` (Kotlin + WebView, sin dependencias de runtime, `com.novaplay.tv`) que abre NovaPlay desde el menú del Chromecast y encuentra el servidor por mDNS (`_novaplay._tcp`, validado con `/api/health` `app=novaplay`). Doc: [`docs/control-center/NOVAPLAY-TV.md`](docs/control-center/NOVAPLAY-TV.md); skill `novaplay-tv`; scripts `scripts/tv-build.sh|tv-discover.sh|tv-install.sh|tv-logs.sh`. Compilar con `scripts/tv-build.sh`. **Instalar por ADB solo con autorización expresa** (el usuario activa la depuración inalámbrica y empareja). La APK no guarda tokens y solo navega al origen autorizado (red local). Connect confirmado físicamente (QR + envío al Chromecast); la validación física de la APK sigue pendiente.

### Procedimiento ADB aprendido con el Chromecast (2026-12-16)
- El usuario activa Opciones de desarrollador → Depuración inalámbrica → «Vincular con código» y te da el **código de 6 dígitos** (no lo guardes en archivos ni docs). Si no da el puerto, se obtiene **por mDNS sin enviar nada**: `dns-sd -B _adb-tls-pairing._tcp local` → `dns-sd -L <instancia> _adb-tls-pairing._tcp local` (puerto) → `dns-sd -G v4 <host>.local` (IP; comprueba que es el Chromecast, 192.168.1.13 la última vez).
- Emparejar: `echo CÓDIGO | adb pair IP:PUERTO_VINCULACIÓN`. El puerto de **conexión** es otro: `adb mdns services` (`_adb-tls-connect._tcp`); luego `adb connect IP:PUERTO_CONEXIÓN`. Ambos puertos cambian en cada sesión de depuración.
- Antes de instalar confirma que el equipo está libre (`dumpsys audio`/`media_session`; solo lectura) y usa `scripts/tv-install.sh <serial> --yes` (solo `com.novaplay.tv`, `install -r` conserva datos). No abrir la app en la TV ni cambiar ajustes sin que se pida.
- Apagar la depuración solo si el usuario lo pide: `adb -s <serial> shell settings put global adb_wifi_enabled 0` (verificado: el servicio mDNS desaparece). Después `adb disconnect` y `adb kill-server` (el daemon lo arrancas tú).
- Trampas de shell en zsh: no guardes `adb -s X` en una variable (usa una función `a(){ adb -s X "$@"; }`); en macOS `sed -i ''`. `am start` de actividades no exportadas (Settings) da SecurityException: es correcto.
- Pruebas sin televisor: emulador `novaplay_tv` (ver skill `novaplay-tv`) contra un servidor **aislado**; el NSD del emulador sí ve el mDNS real de la LAN, así que no pulses el servidor de producción en el selector (registraría un dispositivo).

Online Artwork Integration — TMDB (2026-12-18): carátulas (poster/backdrop/logo/temporadas) de TMDB descargadas una vez a `data/generated-artwork/` con procedencia; prioridad manual aprobada/bloqueada > TMDB aprobada > local > fotogramas; ambiguas a mano; nunca en el escaneo; masiva en dos pasos (`/admin/artwork-tmdb`). Doc, configuración, atribución y pendientes: [`docs/control-center/TMDB-ARTWORK.md`](docs/control-center/TMDB-ARTWORK.md). **Token configurado; piloto y catálogo completo aplicados (88 series + 16 películas en TMDB; sin ambiguas pendientes).** Nunca imprimir el token. Para series/películas nuevas: TMDB primero si está configurado (skills `series-artwork`, `series-onboarding`, `movie-onboarding`).

Cinema Experience (2026-12-19): Smart Skip (huella de audio, detecciones pendientes hasta aprobar en `/admin/smart-skip`), siguiente episodio con cuenta atrás, Modo Ambiente por dispositivo, hero con logo dinámico y reproductor premium. Doc: [`docs/control-center/CINEMA-EXPERIENCE.md`](docs/control-center/CINEMA-EXPERIENCE.md); skills `novaplay-cinema-experience`, `novaplay-smart-skip`. Migración SQLite #5 (automática; copia previa de la BD). TV física **no validada**. Activar requiere `npm run build` + reinicio del 3000 por el usuario.
