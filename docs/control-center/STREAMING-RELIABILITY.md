# Streaming Reliability & Health (2026-12-18)

Informe técnico de la fase «Streaming Reliability & Health». Skill asociada: `.claude/skills/novaplay-streaming-reliability/SKILL.md`.
Todo se validó en un **servidor aislado** (puerto 3199, `DATA_DIR` y vídeos sintéticos temporales, frontend compilado a otro directorio). El servidor del puerto 3000 **no se tocó ni se reinició**; los cambios se activan cuando el usuario haga `npm run build` y reinicie (ver «Activación»).

## 1. Causas raíz (con evidencia)

Reproducidas **antes** de corregir, con el código anterior (respaldo `data/code-backups/src-20261217-2332-prestreaming.tgz`) en un servidor aislado, con la misma carga: 5 rondas de 60 cortes a mitad de Range, 60 cortes inmediatos (RST) antes de recibir cabeceras, 15 POST de telemetría cortados a mitad del cuerpo y 60 imágenes abortadas.

| Error | Tipo | Causa raíz | Evidencia |
|---|---|---|---|
| `ERR_STREAM_UNABLE_TO_PIPE: Cannot pipe to a closed or destroyed stream` | **Condición de carrera** (cancelación legítima mal tratada) | `streamFile` hace `await realpath` + `await stat` antes del `pipeline`. Si el cliente se va durante esos `await` (saltar en la barra, cambiar de episodio, cerrar la pestaña), la respuesta ya está destruida y `pipeline` lanza este código, que **no estaba** en la lista de desconexiones normales → llegaba al middleware global → `console.error` + intento de 500 sobre un socket muerto. | Código anterior: 6 errores (12 líneas de log) en 5 rondas; código nuevo: **0**. |
| `BadRequestError: request aborted` y `ECONNABORTED` | **Cancelación legítima** registrada como error | `navigator.sendBeacon` en `pagehide` (y `fetch keepalive`) manda `playback-event`; si la pestaña muere a mitad del cuerpo, `raw-body` lanza `request aborted` (`code ECONNABORTED`). El middleware global lo trataba como error interno no controlado (log de pila + 500). El mismo código sale de `res.sendFile` si se aborta una imagen. | 75 errores en 5 rondas (anterior); **0** (nuevo). |
| «Error de reproducción» (log `MediaError 2`) | **Error real de red del cliente sin recuperación** | `VideoPlayer` trataba `MediaError 2` (red) como fallo definitivo: pantalla de error, sin reintento ni conservar la posición. Además, un corte sin evento `error` (Chrome reintenta en silencio) dejaba un spinner infinito. | Prueba con proxy TCP cortable: ver §3. |

Otros defectos reales encontrados al auditar y probar (no estaban en la lista, pero eran causas latentes):

1. **Contador `active` y variantes fijadas** (`StreamStats.begin`, `routes/playback.ts`): `res.once('close')` se registraba **después** de los `await` previos; si el cliente ya se había ido, `close` no volvía a emitirse → transferencia «activa» para siempre y variante de la caché protegida (`acquire` sin `release`) hasta reiniciar. Ahora `active` se decrementa en `track.end()` y `release` es idempotente y se llama en `finally`.
2. **Una transferencia completa se clasificaba como cancelada** (hallado por una prueba): el `close` posterior a `finish` aborta la señal del pipeline. Se detecta `writableFinished` con todos los bytes enviados.
3. **`<video>` desmontado sigue descargando** hasta que el GC lo recoge: tras cerrar el reproductor el servidor seguía sirviendo bytes (`activeTransfers=1` 3,5 s después). Ahora `attachVideo` hace `pause(); removeAttribute('src'); load()` al desmontar.
4. **Cambio de pista de audio encadenado perdía la posición** (`applyAudio` leía `videoRef.current?.currentTime ?? 0` con el `<video>` ya desmontado → reanudaba en 0).
5. **Trabajos FFmpeg huérfanos**: si se cerraba el reproductor durante una preparación, el trabajo seguía hasta terminar. Ahora se cancelan por falta de interés (ver §2).
6. **JSON inválido → 500** (ahora 400) y **límite de escrituras de perfiles aplicado a todo `/api`** (preexistente, afectaba a NovaPlay Connect): `createProfilesRouter` se monta en la raíz de `/api` y su limitador de 60 escrituras/min por IP contaba también los POST del televisor (estado cada 2 s + acks + comandos). En ráfagas el televisor recibía 429 y los comandos remotos acababan en `timeout`. Ahora solo cuenta `/profile*`. Reproducido (31 × 429 con el código anterior; 0 con el nuevo).
7. Los errores reales ya no van a `console.error`: se registran en el log estructurado (componentes `streaming` y `http`) y como incidencia en SQLite.

## 2. Soluciones (backend)

- `streaming/disconnect.ts`: clasificación única de desconexiones (`ECONNRESET`, `EPIPE`, `ECONNABORTED`, `ERR_STREAM_PREMATURE_CLOSE`, `ERR_STREAM_UNABLE_TO_PIPE`, `request.aborted`, `AbortError`…) frente a errores reales (`EIO`, `ENOENT`…).
- `streaming/streamFile.ts`: comprueba que la respuesta siga viva **entre cada fase**, abre el archivo con `FileHandle` (dueño único del descriptor, cerrado en `finally`), cancela el pipeline con `AbortSignal` al cerrarse la respuesta y **devuelve** un `StreamOutcome` (`completed | client-closed | rejected | error`) en lugar de lanzar. Sin cambios en 200/206/416, `If-Range`, `HEAD`, `Content-Length` ni `Accept-Ranges` (`range.test.ts` intacto).
- `streaming/serve.ts` (`serveTracked`): envoltorio común de `/api/stream` y `/api/playback/.../stream`; cierra el seguimiento exactamente una vez, registra solo los errores reales.
- `streaming/StreamStats.ts`: `aborted` = cancelaciones normales, `errors` = fallos reales; `begin()` devuelve `end(outcome)`.
- `streaming/StreamIncidents.ts` + migración SQLite #4 (solo añade): tabla `stream_incidents` y columnas `startup_ms`, `reconnects`, `cancelled_requests`, `mode` en `playbacks`. Agrupa repeticiones idénticas (30 s). Retención = `RETENTION_EVENT_DAYS` (90). **No se borra nada existente**: migración verificada sobre una copia de la base real (1 perfil, 3 dispositivos vinculados, 194 progresos, 393 reproducciones intactos).
- `app.ts` (middleware global): desconexión → nivel debug y sin respuesta; 4xx del analizador de cuerpos → su código; error real → log estructurado + incidencia + 500.
- `playback/PlaybackEngine.ts`: **cancelación por falta de interés**. `resolve()` (sondeado cada 1 s por cada reproductor) renueva `lastInterestAt`; sin sondeos durante 60 s (en cola) o 120 s (en ejecución) el trabajo se cancela (`SIGTERM` a FFmpeg, se borra el `.part`, no queda `failed`). Cualquier otro dispositivo que sondee el mismo trabajo lo mantiene vivo (consumidores concurrentes). El margen cubre pestañas en segundo plano.

## 3. Recuperación del reproductor

`frontend/src/lib/recovery.ts` (política pura, con pruebas) + `VideoPlayer.tsx`:

- Ante `error` del `<video>` se **sondea el origen** (Range de 1 byte, 5 s): sin respuesta/5xx → recuperable; 404 de variante adaptada → un único plan nuevo; 404/410/422 del archivo → «Contenido no disponible»; origen sano → fallo de decodificación → el motor escala de modo (comportamiento anterior).
- **Atasco sin error** (Chrome reintenta en silencio): tras 8 s de buffering se sondea el origen; si no responde se trata como corte.
- Hasta **3 reintentos** (1 s, 3 s, 7 s). El contador solo se reinicia tras **15 s de reproducción estable**: sin bucles infinitos. Sin red (`navigator.onLine=false`) se espera al evento `online` (máx. 90 s) sin gastar intentos.
- Se conservan la **última posición válida** (la del reproductor, el destino de un salto en curso o el progreso guardado; nunca 0 por un error), el **modo/pista de audio y los subtítulos** (son estado del componente; solo cambia el origen), la velocidad y la pausa.
- Estados visibles: «Conexión perdida», «Reconectando… (intento n de 3)» con «Reintentar ahora» y «Volver», «No se pudo recuperar…» con «Reintentar», «Contenido no disponible» (con «Siguiente episodio» si existe). Controles enfocables (mando de TV).
- Telemetría nueva: `startup` (ms hasta el primer fotograma, medido en el cliente) y `reconnect` (se envía **al recuperar**: durante el corte la petición se perdería). Los eventos `seek` se coalescen (400 ms) para no agotar el límite de telemetría con saltos repetidos.
- `usePlayback` tolera cortes de red al sondear el plan (4 reintentos con espera creciente).
- Compatibilidad: sin APIs nuevas del navegador (`fetch`, `AbortController`, eventos `online/offline`), mismos contratos de Connect; Chromecast/Android TV se probaron con el UA de Chromecast (WebView Chromium) en Chrome real, **no en el televisor físico**.

## 4. Streaming Health (`/admin/streaming`)

Una sola llamada `GET /api/admin/streaming/health` (protegida) agrega **datos reales** de las fuentes existentes: `SessionManager` (sesiones, dispositivos, reproducciones, modo, bytes, velocidad HTTP observada), `StreamStats`, `MetricsCollector` (CPU/memoria/bucle de eventos), `PlaybackEngine` (trabajos FFmpeg) y SQLite. Nada se simula; lo que no se puede medir es `null` → **«N/D»** con el motivo.

Métricas: reproducciones simultáneas (y pico), dispositivos y contenido, ancho de banda por sesión y total, bytes servidos, resolución y códecs, Direct Play / Remux / Audio / Transcoding (activas y 24 h), CPU y memoria (sistema y proceso NovaPlay), bucle de eventos, buffering, tiempo de inicio (medio y p95, solo con medidas reales), reconexiones, cancelaciones normales, errores reales, trabajos de preparación e **historial de incidencias** (filtrable). Identidad visual: la del Control Center (oscuro con acentos violeta), componentes y gráficos existentes (`Card`, `Stat`, `LineChart`), responsive (escritorio, tablet, móvil).

Limitaciones: «tiempo de inicio» y «reconexiones» dependen del reproductor (los clientes antiguos no los envían → N/D/0); el ancho de banda por sesión es la velocidad HTTP entregada en ventanas de ~5 s (no el bitrate del vídeo); las cancelaciones normales son un contador desde el arranque (y por reproducción en SQLite), no una lista.

## 5. Pruebas

### Automatizadas
- Backend: `npm test -w backend` → **25 archivos, 311 pruebas** (antes 24/295). Nuevo `backend/test/streaming-reliability.test.ts` (16): clasificación de desconexiones; `streamFile` con respuesta destruida antes de empezar (la carrera exacta), 20 cierres a mitad de transferencia sin fuga de descriptores (`/dev/fd`), 206 y 416 exactos; contadores; incidencias (agrupación y poda); eventos nuevos; POST abortado y JSON inválido; 12 cortes + 20 RST contra `/api/stream` (active=0, errores=0, log sin errores); límite de perfiles vs Connect; endpoint Streaming Health (401 sin sesión, N/D); cancelación de trabajos huérfanos (reloj inyectado) y **cancelación real de FFmpeg** (mata el proceso, borra `.part`, no queda `failed`).
- Frontend: `npm test -w frontend` → 14 archivos, 89 pruebas (incluye `recovery.test.ts`: clasificación, reintentos acotados, posición).
- `npm run typecheck` (backend + frontend) sin errores. Build verificado compilando a directorios aparte (backend `tsc -p tsconfig.build.json --outDir`, frontend `vite build --outDir`): sin errores; **`backend/dist` y `frontend/dist` de producción no se modificaron** (regla: el build lo hace el usuario).

### Extremo a extremo (Chrome real por CDP contra el servidor aislado; un proxy TCP entre navegador y servidor permite cortar la red)
18/18 PASS: (1) serie y película en Direct Play; (2) 60 saltos programáticos + 20 por teclado; (3) 4 cambios de episodio en 600 ms → reproduce el último; (4) cerrar el reproductor → 0 transferencias activas; (5) progreso reanudado; (6a) corte corto de red; (6b) corte de 12 s → «Reconectando…» y vuelve a la posición del salto; (6c) corte de 45 s → se rinde tras 3 intentos con mensaje y «Reintentar» funciona al volver la red; (7) tres contextos aislados (escritorio, iPhone UA, Chromecast UA) reproduciendo a la vez, vistos en Streaming Health; (9) cambio de pista de audio (remux) conservando la posición; (11) 0 transferencias activas, descriptores estables, 0 errores reales.
NovaPlay Connect, 13/13 PASS: TV (contexto con UA de Chromecast) muestra código, «celular» (API con sesión de perfil) aprueba, `open` confirmado, pausar/reproducir/saltar, 10 saltos rápidos, cambio de episodio con reemplazo, informe de pistas, **cambio de audio remoto** conservando la posición y `stop`.

### Mediciones antes / después (misma carga, mismo equipo, servidores aislados con el código anterior y el nuevo)
Carga: 5 × (60 cortes a mitad de Range + 60 RST + 15 POST abortados + 60 imágenes abortadas) y luego 3 × (3 clientes × 25 Range de 2 MB con corte).

| Métrica | Antes | Después |
|---|---|---|
| Errores `UNABLE_TO_PIPE` | 6 (12 líneas) | 0 |
| `request aborted` / `ECONNABORTED` | 75 / 75 | 0 / 0 |
| Errores «no controlados» en el log | 81 | 0 |
| Latencia al 1.er byte p50 / p95 | 2,7–2,9 / 5,6–6,3 ms | 2,8–2,9 / 5,3–6,1 ms |
| Caudal (loopback) | 1228–1325 MB/s | 1260–1279 MB/s |
| RSS tras la carga | 304→309 MB | 301→311 MB |
| Descriptores abiertos tras la carga | 57 → 57 | 52 → 52 |
| CPU del proceso (3 clientes, sin vídeo real) | 15–30 % | 23–26 % |
Sin diferencias apreciables de rendimiento (ruido de medición); la mejora es de **corrección**. Con 3 reproducciones reales de 720p (Direct Play) simultáneas en Chrome, Streaming Health midió CPU del proceso ≈0,3 % y bucle de eventos p99 ≈1,5 ms. Medido en un Mac con carga de fondo; no es un benchmark de laboratorio.

## 6. Limitaciones y lo que NO se validó
- **TV física (Chromecast / NovaPlay TV APK): no validada.** Solo se probó con Chrome y el UA de Chromecast. Antes de darla por buena: reproducir, saltar, cortar el Wi‑Fi del televisor 10 s y confirmar «Reconectando…» (ver `SMARTTV-CHECKLIST.md`).
- iPhone/Safari real: no probado (solo emulación de UA y viewport en Chrome). `sendBeacon`/`online` existen en Safari; el comportamiento del búfer de Safari ante cortes puede diferir.
- El corte de red se simuló con un proxy TCP local; un Wi‑Fi real puede degradarse sin cortar (el detector de atasco solo actúa si el origen **no responde** a la sonda).
- Transcodificación de vídeo bajo carga real multi‑dispositivo y VideoToolbox: la cancelación real de FFmpeg se probó con libx264; con VideoToolbox el proceso es el mismo `ffmpeg` hijo.
- El historial de incidencias no incluye cancelaciones normales (solo contadores).

## 7. Procedimiento de diagnóstico
1. `/admin/streaming`: «Errores reales» (debe ser 0), «Cancelaciones normales» (puede ser alta), incidencias de 24 h.
2. Log `data/logs/homeflix.log`: `streaming` (error real al servir), `http` (no controlado), `playback` (preparación fallida). Una cancelación del cliente solo aparece con `LOG_LEVEL=debug` (componente `http`).
3. SQLite (solo lectura): `SELECT * FROM stream_incidents ORDER BY ts DESC LIMIT 20;` y `startup_ms/reconnects/cancelled_requests/mode` en `playbacks`.
4. Reproducir un caso en servidor aislado: ver la skill (`DATA_DIR` temporal, `PORT=3199`, proxy TCP cortable, Chrome por CDP).

## 8. Activación en producción (la hace el usuario)
`npm run build` y reiniciar el servidor del puerto 3000 cuando no haya reproducciones activas (Streaming Health ya mostrará «Simultáneas 0»). La migración #4 se aplica sola al arrancar; respaldo previo de la base: `data/backups/homeflix-pre-streaming-health-20261218.db`; respaldo del código: `data/code-backups/src-20261217-2332-prestreaming.tgz` (antes) y `src-20261218-0010-streaming-final.tgz` (después, con los cambios al cierre de la fase 1 de esta sesión).

## Capturas
`streaming-health-desktop.png`, `streaming-health-tablet.png`, `streaming-health-mobile.png`, `streaming-health-empty.png` (sin datos: «N/D»), `player-reconnecting.png`, `player-connection-failed.png` (en esta carpeta).
