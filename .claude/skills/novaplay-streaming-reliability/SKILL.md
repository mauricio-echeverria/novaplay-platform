---
name: novaplay-streaming-reliability
description: Diagnostica y mantiene la fiabilidad del streaming de NovaPlay — errores ERR_STREAM_UNABLE_TO_PIPE / "request aborted" / ECONNABORTED / "Error de reproducción", desconexiones de clientes, reconexión del reproductor, cancelación de trabajos FFmpeg y la sección Streaming Health (/admin/streaming). Úsala cuando aparezcan esos errores en el log, el vídeo se corte o se quede en "cargando", o al tocar streamFile, StreamStats, el manejo de errores global o VideoPlayer.
---

# novaplay-streaming-reliability

Reglas de `AGENTS.md` vigentes (solo lectura sobre `media/`, local, sin commits, no reiniciar el puerto 3000 con reproducciones activas). Causas raíz y mediciones: `docs/control-center/STREAMING-RELIABILITY.md`.

## Principio
Un cliente que corta la conexión (saltar, cerrar el reproductor, perder el Wi‑Fi) es **normal**. Se cuenta como *cancelación*, no se registra como error. Solo los fallos reales (lectura de disco, 5xx) son *incidencias*. No se arregla ocultando mensajes del log: se evita la causa.

## Diagnóstico rápido
1. `/admin/streaming` (Streaming Health): «Errores reales» debe ser 0; «Cancelaciones normales» puede ser alta. Incidencias de las últimas 24 h con tipo, dispositivo y contenido.
2. `data/logs/homeflix.log` (JSONL): componentes `streaming` (error real al servir), `http` (error no controlado; las cancelaciones solo en nivel debug), `playback` (preparación fallida, reconexión).
3. Tabla `stream_incidents` y columnas `startup_ms`, `reconnects`, `cancelled_requests`, `mode` de `playbacks` (SQLite, solo lectura).
4. Atasco sin error en el cliente: el reproductor sondea el origen tras 8 s de buffering; si no responde pasa a «Conexión perdida → Reconectando (n/3)».

| Síntoma | Causa típica | Dónde |
|---|---|---|
| `ERR_STREAM_UNABLE_TO_PIPE` | respuesta destruida antes del `pipeline` (carrera con los `await` de realpath/stat/open) | `streaming/streamFile.ts` (comprueba `responseUnusable` entre fases) |
| `BadRequestError: request aborted` / `ECONNABORTED` | POST de telemetría cortado (sendBeacon en `pagehide`) o imagen abortada | `app.ts` `onError` + `streaming/disconnect.ts` |
| Transferencia «activa» que nunca baja / variante fijada en caché | `res.once('close')` registrado tras el cierre | `streaming/serve.ts`, `routes/playback.ts` (release idempotente) |
| Descarga tras cerrar el reproductor | `<video>` desmontado sigue descargando hasta el GC | `VideoPlayer` `attachVideo` (`removeAttribute('src'); load()`) |
| FFmpeg sigue tras cerrar el reproductor | nadie sondea el trabajo | `PlaybackEngine.sweepOrphans` (60 s en cola / 120 s en ejecución) |

## Invariantes a conservar al modificar
- `streamFile` devuelve un `StreamOutcome` (`completed` | `client-closed` | `rejected` | `error`); **nunca** lanza por desconexión. Antes de cada `await` posterior a otro, comprobar si la respuesta sigue viva; el descriptor lo posee un `FileHandle` cerrado en `finally`. El `close` posterior a `finish` aborta la señal: un envío completo es `completed`.
- Todo seguimiento de petición se cierra con `track.end(outcome)` (idempotente); `active` no depende del evento `close`.
- Range: 200/206/416, `If-Range`, `HEAD` y `Content-Length` exactos (`backend/test/range.test.ts`, `streaming-reliability.test.ts`).
- Cancelar trabajos FFmpeg solo por **falta de interés** (nadie sondea `/playback`): otro dispositivo que sondee renueva el trabajo. Un trabajo cancelado no queda `failed`.
- Reproductor: reintentos limitados (`lib/recovery.ts`: 1 s, 3 s, 7 s; contador se reinicia tras 15 s de reproducción estable), posición/audio/subtítulos conservados (`startAt`), 404 de variante → un solo nuevo plan, 404 de archivo → «Contenido no disponible». El evento `reconnect` se envía **al recuperar** (durante el corte se perdería).
- No presentar datos simulados: lo que no se puede medir es `null` → «N/D».

## Validación (servidor aislado, nunca el 3000)
`DATA_DIR` temporal + `MEDIA_ROOT` con vídeos sintéticos (`ffmpeg -f lavfi testsrc2`), `PORT=3199 HOST=127.0.0.1 MDNS=off FRONTEND_DIST=<build aparte>`. Reproducir con Chrome headless por CDP; cortar la red con un proxy TCP (cortar/limitar ancho de banda) **entre** navegador y servidor: Chrome reintenta en silencio pequeños cortes, por eso hace falta saltar a una zona no almacenada durante el corte. Criterios: 0 `UNABLE_TO_PIPE`/`request aborted` en el log, `activeTransfers` = 0, descriptores estables (`lsof -p`), Direct Play/Remux/Audio verificados, `npm run typecheck && npm test && npm run build` (el build lo hace el usuario o con `--outDir` aparte).
