---
name: novaplay-operations
description: Opera y diagnostica el servidor NovaPlay en marcha (Control Center /admin): estado, sesiones, recursos, errores de reproducción, trabajos FFmpeg, almacenamiento, rendimiento y salud. Úsala cuando algo "va lento", "no reproduce", el Mac se calienta o hay que revisar quién está viendo qué.
---

# novaplay-operations — operar y diagnosticar NovaPlay

Procedimiento para **Claude Code**. **No es el Control Center** (ese es el panel `/admin` que corre dentro de la app y no depende de ningún agente).
Esta skill usa sus endpoints y registros para diagnosticar. Solo lectura salvo que el usuario pida una acción concreta.
Mantener las reglas de `AGENTS.md`: nada de modificar `media/`, sin Internet, sin commits.

## Acceso
- Todo `/api/admin/*` exige sesión de administrador (cookie `hf_admin` + `X-CSRF-Token` en POST). **Nunca** inventar ni guardar contraseñas; si no está configurado: pedir al usuario que ejecute `npm run admin:set-password` (hash scrypt en `data/admin.json`, 0600).
- Para diagnosticar sin credenciales: `GET /api/health` (público), `data/logs/homeflix.log` (JSONL, solo lectura) y `node scripts/library-audit.mjs`.
- Para pruebas, levantar una **copia** en otro puerto (`DATA_DIR=<copia> PORT=3102 SCAN_INTERVAL_SECONDS=0 node backend/dist/index.js`) en vez de tocar el servidor del usuario (puerto 3000). Nunca matar el proceso del usuario.

## Diagnóstico por síntoma
| Síntoma | Dónde mirar |
|---|---|
| «Va lento» | `/admin/system`: CPU total vs **proceso NovaPlay**, memoria, lag del bucle de eventos (p99). Si la CPU del proceso es baja y la total alta, no es NovaPlay. |
| «No reproduce» | `/admin/sessions` (estado, errores, buffering) y `/admin/logs` filtrando `error`. Comprobar códec/contenedor del episodio (`/admin/library`): sin transcodificación, MKV/HEVC/AC3 pueden fallar. |
| Cortes / buffering | Velocidad HTTP observada vs bitrate nominal; red local del SO (Wi-Fi) vs `/api/stream`; peticiones abortadas (cierres del cliente, normales al saltar). |
| Mac caliente / batería | CPU de FFmpeg: `/admin/jobs` (¿miniaturas/carátulas en cola mientras hay streams?). Los trabajos pesados ya esperan si hay reproducción activa. Temperatura y potencia son **N/D** en macOS sin sudo: no inventarlas. |
| Disco | `/admin/system` → almacenamiento (libre, biblioteca, `data/`). |
| Trabajos fallidos | `/admin/jobs` → error y reintento controlado (máx. 5). Cancelar solo pendientes. |
| ¿Está sano? | Panel `/admin` (Comprobaciones de salud) o `GET /api/admin/health` (9 comprobaciones reales: API, biblioteca, escritura en `data/`, ffmpeg, ffprobe, SQLite, trabajos, sesiones, métricas). |

## Interpretar métricas
- **Sistema operativo** ≠ **proceso NovaPlay**: siempre rotulados distinto. `processPct` es % de la capacidad total; `processCoreMultiple`, % de un núcleo.
- N/D con motivo: batería/temperatura/potencia sin privilegios; red restringida a interfaces LAN con IPv4 privada.
- El ancho de banda «atribuible» a streams es el servido por `/api/stream`; el tráfico de interfaz incluye todo lo demás.
- Tiempo visto: excluye pausas y saltos. «Iniciado» ≠ «completado» (completado = el reproductor llegó al final).
- Sesión desconectada = 60 s sin latido (cada 15 s). Dispositivo ≠ persona; el nombre solo lo pone el administrador.

## Datos
SQLite `data/homeflix.db` (WAL): métricas por minuto (7 d) y hora (30 d), eventos (90 d), reproducciones, dispositivos, auditoría. Registros: `data/logs/` (rotación 5 MB × 5, 14 d). Es seguro borrar `data/`; se pierde histórico, no la biblioteca.

## Agente vs servicio
Esta skill, `series-*` y demás viven en `.claude/skills/` y solo las usa Claude Code. Las funciones de la app (Artwork Service, Control Center, Session Manager, JobQueue) corren en el servidor sin agente. (Nota: las skills antiguas estaban en `.github/skills`; ya no existe esa carpeta, el proyecto es local sin GitHub.)

## Cliente TV real
Si un cliente aparece como `mobile` con `Chromecast`/`Google TV` en el UA, es el Chromecast (corregido en `userAgent.ts`; surte efecto al reiniciar). Para diagnosticar el equipo: `docs/control-center/TV-DISCOVERY.md` (puertos 8008/8009/8443/6466/6467, DIAL, ADB desactivado) y `scripts/tv-diag-server.mjs`. No ejecutes comandos que cambien el estado del TV sin autorización.
