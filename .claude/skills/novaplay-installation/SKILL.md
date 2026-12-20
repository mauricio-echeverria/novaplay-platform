---
name: novaplay-installation
description: Coordina la instalación de NovaPlay en un equipo nuevo (macOS o Ubuntu) y el onboarding inicial. Úsala para verificar requisitos (Node 22.13+, FFmpeg), ejecutar setup.sh de forma idempotente, validar una instalación desde cero (clon limpio, primer perfil, serie y película de prueba, carátulas de respaldo, Range, persistencia tras reinicio) y para guiar el onboarding de biblioteca con o sin Claude. No la uses para cambios normales en una instalación existente.
---

# novaplay-installation

Instalación y onboarding de NovaPlay en un equipo nuevo. Documentación de referencia: `docs/INSTALLATION.md`, `docs/LIBRARY-ONBOARDING.md`, `docs/CONFIGURATION.md`.

## Reglas

- **No toques una instalación existente**: no ejecutes `setup.sh` sobre `data/` o `media/` reales sin autorización explícita, no reinicies el puerto 3000 y no modifiques la base de producción.
- **Pruebas en clon limpio**: `git clone` del repositorio (o `git worktree`) fuera del proyecto original, con `DATA_DIR`, `MEDIA_ROOT`, `MOVIES_ROOT` y `PORT` propios. Nunca reutilices `node_modules`, `.env`, `data/`, `media/` ni `dist/` del original.
- **Medios de prueba sintéticos**: genera vídeos con FFmpeg (`testsrc` + `sine`), nunca con contenido personal.
- **Sin datos personales** en el repositorio ni en la documentación: ejemplos genéricos, sin nombres de perfil, IP privadas ni rutas de usuario.
- **Asistente**: solo se activa con base vacía (sin perfiles y sin catálogo). Sus endpoints `/api/setup/*` crean el acceso admin solo desde loopback.

## Procedimiento

1. **Requisitos**: `./setup.sh --check`. Node ≥ 22.13 (con Node 20 `node:sqlite` no carga), npm, FFmpeg/FFprobe (recomendado).
2. **Preparación**: `./setup.sh` (idempotente): crea `.env` solo si falta, carpetas `media/` y `data/`, `npm ci` si falta `node_modules`, `npm run db:init -w backend`, `npm run build`. Ejecútalo dos veces para comprobar que la segunda no cambia nada.
3. **Arranque** en un puerto de prueba: `PORT=<p> DATA_DIR=<d> MEDIA_ROOT=<m> MOVIES_ROOT=<mm> MDNS=off ./start.sh` (o `npx tsx src/index.ts` en `backend/`).
4. **Asistente**: `GET /api/setup/status` → `needed: true` con biblioteca vacía. Crear acceso admin (`POST /api/setup/admin`, desde loopback), primer perfil (`POST /api/profiles`), escaneo (`POST /api/library/refresh`). Al crear el perfil, `needed` pasa a `false`.
5. **Contenido de prueba**: serie `Serie de prueba/Season 01/S01E01.mp4` y película `Película de prueba (2024)/pelicula.mp4`, generadas con FFmpeg. Escanear y comprobar `GET /api/series` y `GET /api/movies`.
6. **Reproducción**: `GET /api/stream/<episodeId>` con `Range: bytes=0-1023` debe responder 206.
7. **Persistencia**: reinicia el servidor y comprueba perfil, catálogo y progreso.
8. **Admin**: `/api/admin/*` sin sesión → 401.
9. **Sin Claude y sin TMDB**: todo lo anterior debe funcionar sin token y sin skills.
10. **Pruebas automatizadas**: `npm run typecheck`, `npm test -w backend -- --testTimeout=60000`, `npm test -w frontend`, `npm run build` (a un directorio alternativo si hay un servidor de producción).

## Onboarding de biblioteca

- Con Claude: `series-onboarding`, `movie-onboarding`, `series-metadata`, `series-artwork`, `media-compatibility`, `novaplay-validation`.
- Sin Claude: `scripts/library-audit.mjs`, `scripts/reorganize-series.mjs <ruta>` (simulación por defecto), `scripts/organize-movies.mjs`, `scripts/episode-metadata.mjs`, `scripts/artwork-candidates.mjs`, y el Control Center (`/admin/metadata`, `/admin/artwork`, `/admin/artwork-tmdb`).

## Informe

Comandos de instalación ejecutados, sistema operativo y versiones (Node, npm, FFmpeg), resultados de cada paso, pruebas automatizadas, limitaciones (p. ej. sistemas no probados) y cualquier cambio en `.env` o datos reales (debe ser cero).
