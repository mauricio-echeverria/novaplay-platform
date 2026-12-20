---
name: novaplay-validation
description: Valida NovaPlay tras cambios — pruebas, typecheck, build, regresiones de streaming/Range, motor de reproducción, seguridad del Control Center, integridad de originales y capturas. Úsala antes de dar por terminada cualquier modificación de backend, reproductor o Control Center.
---

# novaplay-validation

Coordina comprobaciones que ya existen; no las reescribe. Reglas de `AGENTS.md`: no modificar `media/`, sin Git/GitHub, sin conversiones masivas.

## Orden (barato → caro)
1. `npm run typecheck && npm test && npm run build` (backend 179+ tests, frontend 30+). Si falla algo, arreglar la causa; no desactivar pruebas.
2. `node scripts/library-audit.mjs [--compat]` — catálogo, archivos vacíos (0 bytes), compatibilidad.
3. Servidor de pruebas **aparte** (`DATA_DIR=<copia> PORT=31xx node backend/dist/index.js`); nunca el del puerto 3000. Contraseña de pruebas: generar `admin.json` en la copia con `hashPassword`; jamás guardar ni imprimir credenciales reales.
4. Streaming: `curl -H "Range: bytes=0-99" /api/stream/<id>` → 206; reproducir en Chrome (CDP) MP4, un AVI/MPEG4 y un HEVC; comprobar `currentTime` avanza, seek y pausa.
5. Audio dual: `GET /api/episodes/<id>/playback?...&audio=<idx>`; la pista por defecto → `direct`, otra → `remux`; verificar con `ffprobe` y comparando paquetes (`-map 0:<idx> -c copy`).
6. Control Center: 401 sin sesión, 403 sin CSRF/Origin, acciones en la auditoría; `/api/admin/metadata/coverage`, `/system` (almacenamiento incluye caché de reproducción).
7. Integridad: `shasum -a 256 -c` sobre los originales muestreados antes/después.
8. Capturas (escritorio/tablet/móvil/TV 1920×1080) en `docs/`. No afirmar validación en Smart TV física.

## Informe
Resultado PASS / PARTIAL / FAIL por bloque con evidencia (comando + salida breve). Actualizar `docs/control-center/progress.json`. Los listados largos van a archivos, no al chat.

## Bloques de biblioteca y metadatos (añadido)
- Editor de metadatos: PUT sin `confirm` → 400; sin CSRF → 403; claves inexistentes rechazadas; sin `overwrite` no se pisa; JSON corrupto no se sobrescribe (422); historial y restauración (`backend/test/libadmin.test.ts`).
- Integridad/duplicados/copias: `POST /api/admin/library/integrity/run`, `/library/duplicates/scan`, `/backups/app`. Verificar la copia: `node scripts/backup-restore.mjs verify <copia>` y restaurar **solo** en un destino aislado (`restore <copia> --target <carpeta>`; rechaza el proyecto vivo sin `--allow-live`).
- Rendimiento: medir antes/después con un servidor aparte (ralentí CPU/RSS, mediana de 5 peticiones por endpoint). No declarar mejoras sin esa línea base.

## Fase 6 — comprobaciones de preservación
Antes de dar por buena una versión que toque artwork: hash SHA-256 de `data/generated-artwork/**` antes y después de dos `POST /api/library/refresh` (deben ser idénticos) y las pruebas `artwork-preservation`. Copia previa: `VACUUM INTO` de SQLite + copia de `generated-artwork` en `data/backups/`.

## Organización e integridad (reglas permanentes)
- Tras reorganizar: SHA-256 antes/después (manifiesto en `data/reorg/`), `npm run typecheck && npm test && npm run build`, escaneo en servidor AISLADO (otro puerto + `DATA_DIR` copiado) y comparar `/api/library/issues`: deben bajar los avisos sin ocultar problemas reales.
- Los tests de escáner con nombres reales viven en `backend/test/scanner-names.test.ts`; añade allí cada nombre problemático nuevo.
- Verifica que los archivos de 0 bytes no encolan trabajos FFmpeg y que no hay progreso/favoritos huérfanos tras cambiar IDs.

## Películas (Fase 7)
Validar además: `/api/movies`, `/api/movies/:id`, Range 206 sobre `mediaId`, `/movies` (3 controles), detalle sin temporadas, Continuar viendo/Mi lista/Buscador con películas, Control Center (Biblioteca, Integridad, Sesiones). `npm test` incluye `backend/test/movies.test.ts` y `frontend/test/movies.test.ts`.

## Dispositivos TV reales (Fase TV)
Diferencia siempre prueba **real** (en el Chromecast/TV) de **simulada** (Chrome headless). Antes de afirmar compatibilidad TV: identifica el cliente real en `devices`/`playbacks` (el UA manda, no el nombre de la marca), usa la página `scripts/tv-diag-server.mjs` (informe en `data/tv-diag/`) y sigue `docs/control-center/TV-DISCOVERY.md` (§12 plan de validación de Connect). No marques PASS en hardware lo que solo pasó en Chrome. `userAgent.ts` debe clasificar Chromecast/Google TV como `tv` (`backend/test/useragent.test.ts`).

## Carátulas TMDB (2026-12-18)
Tras tocar artwork/TMDB: `backend/test/tmdb.test.ts` (TMDB simulado: coincidencia, remakes, ambiguas, validación, prioridad, bloqueo, offline, token ausente de `data/`). E2E con servidor aislado: `fake` TMDB con `TMDB_API_BASE`/`TMDB_IMAGE_BASE`, `DATA_DIR` temporal, preview+apply masivo, **reiniciar el servidor aislado** y comprobar `artworkSource: tmdb`, parar el TMDB simulado y comprobar que `/api/series/:id/poster` sigue sirviendo, SHA-256 de `media/**/poster.*` idéntico antes/después, y que `grep` del token en `data/` no encuentra nada. Nunca usar el token real en pruebas automáticas ni imprimirlo.

## Cinema Experience (2026-12-19)
- Backend con carga alta: usar `npx vitest run --testTimeout=60000` (las pruebas con FFmpeg/sharp pueden exceder 5 s si la máquina está saturada; confirmar que no es lógica).
- Servidor aislado con media **clonada** (`cp -cR`, copy-on-write, no modifica originales), `FRONTEND_DIST` alternativo, Chrome 159 por CDP (`UA ... NovaPlayTV` activa la clase `tv`).
- Inactividad (Modo Ambiente): sobrescribir `Date.now` con un desplazamiento en `addScriptToEvaluateOnNewDocument`.
- Capturas antes/después: segundo servidor aislado con el `frontend/dist` anterior.
- Matar siempre el Chrome headless propio (por puerto de depuración) y los servidores aislados por pid/puerto.
