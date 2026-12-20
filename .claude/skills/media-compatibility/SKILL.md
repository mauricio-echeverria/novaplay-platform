---
name: media-compatibility
description: Evalúa y diagnostica la compatibilidad de reproducción de los vídeos de NovaPlay (códecs, contenedores, pistas de audio/subtítulos, archivos vacíos) y explica o ajusta el motor de reproducción (Direct Play, remux, audio/vídeo transcode, caché). Úsala cuando una serie nueva traiga MKV/AVI/HEVC/AV1/AC3/DTS, un episodio no se reproduzca, falte audio o subtítulos, o haya que revisar la caché de reproducción.
---

# media-compatibility — compatibilidad de reproducción

Procedimiento para **Claude Code**. **No es el motor de la app**: el backend (`backend/src/playback/`) decide y adapta solo, sin Claude, mientras se reproduce.
Esta skill sirve para evaluar series nuevas, diagnosticar problemas y mantener el motor. Reglas de `AGENTS.md`: **nunca** modificar `media/`; sin Internet; sin commits.

## Cómo reproduce NovaPlay (orden de preferencia)
| Modo | Cuándo | Coste |
|---|---|---|
| **Direct Play** | contenedor + vídeo + audio compatibles con el dispositivo | ninguno (`/api/stream`, HTTP Range) |
| **Remux** | códecs bien, contenedor no (MKV→MP4) o se eligió otra pista de audio | segundos, sin pérdida (`-c copy`) |
| **Audio Transcode** | audio no compatible (AC3/EAC3/DTS/FLAC…) | solo audio → AAC estéreo |
| **Video Transcode** | vídeo no compatible (MPEG4 Part 2, HEVC/AV1/VP9 sin soporte, H.264 10 bits) | VideoToolbox (hardware) o libx264 → H.264, misma resolución, nunca se amplía, máx. 1080p |

La decisión usa las **capacidades reales** del navegador (`canPlayType` + `MediaCapabilities`, enviadas como `vc/ac/ct`) y lo que FFprobe encontró **dentro** del archivo; no la extensión ni el User-Agent. Si la reproducción falla de verdad, el reproductor escala (direct→remux→audio→vídeo) conservando la posición y recuerda el fallo en ese dispositivo (`homeflix:playback-learned:v1`).
No hay conversión masiva: solo se prepara el episodio que se abre. Resultado en `data/playback-cache/<episodio>/<clave>.mp4` (escritura atómica `.part`→rename, verificación de duración ±2 %, invalidación si cambia el original, límite `PLAYBACK_CACHE_MAX_GB`, expulsión LRU que respeta lo que se está viendo).

## Evaluar una serie nueva (solo lectura)
```bash
node scripts/library-audit.mjs "<Serie>" --compat    # modo previsto por episodio (perfil conservador H.264+AAC en MP4) + archivos vacíos
```
1. **Archivos de 0 bytes** → la copia no terminó; avisar al usuario (no se pueden reproducir ni probar). Es lo primero que hay que descartar.
2. Leer el resumen: `directo / remux / audio→AAC / vídeo→H.264`. «vídeo→H.264» alto (HEVC, AVI MPEG4) = esa serie tardará la primera vez (el reproductor muestra «Convirtiendo vídeo…» con progreso real). No hace falta convertir nada a mano.
3. Con NovaPlay en marcha, comprobar un episodio de cada tipo: `GET /api/episodes/<id>/playback?vc=h264&ac=aac,mp3&ct=mp4` → `mode`, `reason`, `status` (`preparing` con `progress`/`etaSeconds` reales, luego `ready`).
4. Pistas: `source.audioTracks` / `source.subtitleTracks` (los subtítulos de texto se sirven como WebVTT; los de imagen PGS/VobSub **no** se pueden mostrar).
5. Si un modo falla en un dispositivo real, no tocar el archivo: mirar `data/logs/` (componente `playback`) y la sección «Detalles técnicos» del reproductor.

## Diagnóstico rápido
| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| «El archivo del episodio está vacío (0 bytes)» | copia incompleta | recopiar el original (NovaPlay no lo arregla) |
| Tarda mucho la primera vez | vídeo→H.264 de 1080p (~8× tiempo real con VideoToolbox; `PLAYBACK_ENCODER=libx264` es más rápido pero usa casi toda la CPU) | normal; la segunda vez sale de la caché |
| Sin audio en un MKV | pista por defecto distinta a la deseada | panel del reproductor → elegir pista |
| «No cambia el audio» al probar | elegir la pista que **ya está activa** (la por defecto) no cambia nada: sigue `/api/stream`. Solo una pista no por defecto crea un remux (`/api/playback/<ep>/<clave>/stream`, vídeo `copy`, audio de esa pista; clave de caché distinta por pista). Verifica con `ffprobe` sobre la variante y comparando paquetes con `-map 0:<idx> -c copy`. Chrome no expone `video.audioTracks`, por eso no hay selección nativa. |
| Subtítulos no disponibles | son de imagen (PGS/VobSub) | no convertibles sin OCR |
| Mucho disco usado | caché de variantes | bajar `PLAYBACK_CACHE_MAX_GB`; es seguro borrar `data/playback-cache/` |

## Configuración (`.env`)
`PLAYBACK_ENCODER=auto|videotoolbox|libx264` (auto prueba VideoToolbox con una codificación real y cae a libx264) · `PLAYBACK_CACHE_MAX_GB` (20) · `PLAYBACK_CONCURRENCY` (2; los trabajos de vídeo van de uno en uno).

## Al modificar el motor
Código: `planner.ts` (puro, probado), `ffmpegArgs.ts`, `PlaybackEngine.ts`, `PlaybackCache.ts`, `routes/playback.ts`; cliente: `lib/capabilities.ts`, `components/player/{usePlayback,PlaybackPanel,VideoPlayer}`. Si cambia cómo se generan las variantes, subir `ENGINE_VERSION`. No prometer compatibilidad universal: validar con `backend/test/playback.test.ts` (usa FFmpeg real) y en navegador; una Smart TV física solo cuenta como validada si se probó en ella.

## Archivos vacíos e integridad
Un archivo de 0 bytes **no es reproducible**: el catálogo marca `available:false`, `/api/stream` responde 422 `EMPTY_FILE` y la interfaz muestra «Contenido no disponible». `/admin/library` → Integridad lo clasifica (Crítico) y conserva desde cuándo se detectó. Recuperación segura con copias que aporta el usuario: `node scripts/recover-empty.mjs "<serie>" <carpeta>` (simulación por defecto; valida con ffprobe y SHA-256; el ID de episodio no cambia, así que se conservan metadatos y progreso).

## Archivos vacíos y versiones (reglas permanentes)
- Un archivo de 0 bytes NO genera sonda, miniatura, carátula desde fotogramas ni transcodificación (`MediaProcessing.schedule` lo omite) y no se reintenta en cada arranque. Se registra como `empty` (crítico) en el Monitor de Integridad.
- Cuando se reemplaza por uno válido (`scripts/recover-empty.mjs`), cambia la firma tamaño:mtime y se procesa solo en el siguiente escaneo. Series con todos los vídeos vacíos (Kaiju No. 8) no generan carátulas desde fotogramas.
- Dos archivos del mismo episodio con distinta resolución/fps/duración son versiones alternativas: compara con FFprobe y fotogramas antes de decidir; el escáner prefiere el de nombre estándar y, si no, el más grande.

## Películas (Fase 7)
La película es un episodio S01E01 interno: Direct Play/remux/transcode/audio/subtítulos son idénticos. Los 0 bytes no generan trabajos FFmpeg. Ver `movie-onboarding`.
