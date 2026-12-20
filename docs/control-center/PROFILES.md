# Perfiles y sincronización entre dispositivos (Fase 5)

Todo es local: la misma base SQLite (`data/homeflix.db`, migración #2 de `backend/src/persistence/db.ts`), sin nube ni dependencias nuevas.

## Modelo
- **Perfil** = nombre + avatar + color + PIN opcional + preferencias. Es una etiqueta elegida en el dispositivo; **no** identifica ni autentica a una persona. Elegir perfil **no** es autenticación de administrador (`/admin` sigue con su contraseña).
- Tablas: `profiles`, `profile_favorites`, `playback_progress` (PK perfil+episodio), `playback_history`, `profile_sessions` (hash del token por dispositivo), `device_profiles` (último perfil por dispositivo), `profile_imports` (registro de importaciones). Claves foráneas con `ON DELETE CASCADE`, marcas de tiempo del servidor y un contador `rev` por perfil.
- Archivar un perfil no borra su historial, favoritos ni progreso (se restaura desde `/admin/profiles`). Máximo 12 perfiles.
- Sin perfiles en el servidor la aplicación funciona como antes (favoritos/progreso en `localStorage`). Con ≥1 perfil, un dispositivo sin perfil elegido ve «¿Quién está viendo?». El nombre del primer perfil lo elige el usuario; no se crea ninguno automático.

## Seguridad
- Autorización: `POST /api/profiles/:id/select` (con PIN si lo tiene) emite un token aleatorio de 32 bytes; el servidor guarda solo su SHA-256 (un token por dispositivo, 365 días deslizantes). Los endpoints de datos exigen `X-NovaPlay-Profile: <token>`; **un profileId suelto nunca se acepta**. Los *beacons* (sin cabeceras) envían `profileToken` en el cuerpo. No hay cookie → sin CSRF en estos endpoints.
- PIN de 4–8 dígitos con scrypt (`security/password.ts`); nunca se registra ni se devuelve. 5 fallos por (IP, perfil) → bloqueo 5 min (429 `PIN_LOCKED`). Cambiar o quitar un PIN exige el actual y cierra las sesiones de ese perfil; el administrador puede quitarlo (`/admin/profiles`, auditado).
- **Un perfil sin PIN puede ser elegido por cualquier dispositivo de la red local.** No expongas NovaPlay a Internet. Editar un perfil sin PIN tampoco exige nada más (misma premisa).

## Conflictos entre dispositivos (reglas, en `ProfileService.recordProgress`)
1. El tiempo del servidor manda; cada reproducción tiene un `playbackId` y cada evento un `seq` creciente.
2. Una fila de progreso tiene un único propietario (`playback_id`). Un `playbackId` nuevo toma el relevo; uno ya visto que no es el propietario es `superseded`; dentro del propietario solo cuenta `seq` creciente (`stale` si no).
3. **No** gana «la posición más alta»: retroceder es válido. Completar exige `finish`/ended o ≥ 95 %. Abrir un episodio (pausado, < 10 s) no lo completa ni lo reabre; reanudar uno completado (≥ 10 s reproduciendo) lo marca no completado.
4. Los *tick* se agrupan (≥ 5 s entre escrituras de la misma fila; los eventos relevantes siempre se guardan). Las acciones explícitas (reiniciar, visto, no visto, quitar) fijan un propietario `action:*` para que eventos tardíos no las deshagan.
5. Historial: una fila por (perfil, reproducción); `watched_s` solo suma avance con estado `playing` (sin pausas ni saltos). Borrar es lógico (`hidden`).

## Sincronización
El cliente consulta `GET /api/profile/state?rev=N` cada 10 s, al volver a la pestaña y al enfocar; si no cambió responde `{unchanged}`. El reproductor envía posición por la telemetría existente (latido 15 s + eventos play/pause/seek/finish/stop). Al abrir un episodio se trae el progreso fresco antes de reanudar.

## Migración desde `localStorage`
`/profile` → «Datos de este navegador»: detecta `homeflix:favorites:v1` y `homeflix:progress:v1`, muestra un resumen (`dryRun`), importa al perfil activo con confirmación y no borra nada local. Idempotente (el progreso local solo gana si es estrictamente más reciente) y registrada en `profile_imports`. Se ejecuta desde cada navegador.

## Preferencias
Idioma de audio/subtítulos, subtítulos sí/no, reproducción automática y velocidad. Solo se aplican si el archivo trae esa pista (latino↔castellano se sustituyen entre sí; si no existe, se deja la predeterminada). El motor de reproducción no cambia.

## Endpoints
Públicos (LAN): `GET /api/profiles?device=`, `POST /api/profiles`, `POST /api/profiles/:id/select`, `PATCH /api/profiles/:id`, `POST /api/profiles/:id/archive`.
Con token: `GET /api/profile/state`, `PATCH /api/profile`, `POST /api/profile/logout`, `PUT|DELETE /api/profile/favorites/:seriesId`, `POST /api/profile/progress`, `POST /api/profile/progress/action`, `GET /api/profile/history`, `DELETE /api/profile/history/:id`, `POST /api/profile/import`.
Administrador: `GET /api/admin/profiles`, `POST /api/admin/profiles/:id/{archive,restore,reset-pin}`. Sesiones del Control Center muestran el perfil declarado.

## Copias
Las tablas viven en la misma base, así que la copia de la aplicación (`VACUUM INTO`) incluye perfiles, favoritos, progreso, historial y preferencias; los PIN solo como hash scrypt. Restaurar: `node scripts/backup-restore.mjs restore <copia> --target <carpeta aislada> --apply`.

## Diagnóstico
- «No se guarda mi progreso»: ¿hay perfil activo (`novaplay:profile:v1` en el navegador)? ¿401 en `/api/profile/state`? Revisa Registros (componente `profiles`).
- «Otro dispositivo pisó mi posición»: mira `playback_history` y el `device_id` de `playback_progress`; la regla es «nuevo `playbackId` toma el relevo».
- Perfil bloqueado por PIN: espera 5 min o quita el PIN desde `/admin/profiles`.

## Validación realizada (servidor aislado, 2026-12-14)
Dos contextos de Chrome independientes: A reproduce hasta 303 s, B elige el mismo perfil y reanuda en 303,4 s; un favorito añadido en A aparece en B en < 12 s; un segundo perfil queda vacío; tras reiniciar el servidor persisten perfil, favorito, progreso e historial. Copia → restauración aislada: 3 perfiles, favorito, progreso, historial; PIN solo como hash. Capturas en `docs/control-center/screens-profiles/`. **No** se probó en un Smart TV físico (teclado simulando el mando).
