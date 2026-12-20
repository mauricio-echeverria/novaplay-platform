---
name: novaplay-profiles
description: Gestiona y diagnostica los perfiles de NovaPlay y la sincronización entre dispositivos — crear/archivar perfiles, PIN, migración de localStorage, conflictos de progreso, copias y restauración. Úsala cuando el progreso o los favoritos no coincidan entre dispositivos, un perfil esté bloqueado, haya que importar datos antiguos de un navegador o validar una copia con perfiles.
---
# NovaPlay — Perfiles y sincronización
Diseño completo, endpoints y reglas de conflicto: `docs/control-center/PROFILES.md` (no se repite aquí).

## Procedimientos
- **Gestionar**: usuario → icono de perfil (`/profile`); administrador → `/admin/profiles` (archivar/restaurar con confirmación, quitar PIN). Archivar nunca borra datos.
- **Migrar un navegador**: `/profile` → «Datos de este navegador» → revisar → importar. Idempotente; se repite por navegador; no borra lo local.
- **Sincronización que falla**: 1) ¿hay `novaplay:profile:v1` en el navegador? 2) `GET /api/profile/state` con la cabecera → 401 = sesión caducada o perfil archivado (se vuelve a elegir). 3) Mira `playback_progress.device_id/playback_id` y `playback_history`: un `playbackId` nuevo toma el relevo; eventos viejos devuelven `superseded`/`stale` (comportamiento correcto).
- **Validar progreso**: servidor aislado (`PORT` + `DATA_DIR` propios; nunca el 3000 del usuario), dos contextos de Chrome con carpetas distintas; cierra Chrome con `Browser.close` (matarlo pierde `localStorage` reciente).
- **Copias**: la copia de la aplicación ya incluye las tablas; verificar con `node scripts/backup-restore.mjs verify <copia>` y restaurar con `--target <carpeta aislada> --apply`; comprobar recuentos y que el PIN solo exista como hash.
- **Recuperación**: PIN olvidado → `/admin/profiles` → Quitar PIN (auditado). Perfil archivado por error → Restaurar.

## Reglas
Nunca aceptar un `profileId` sin token; nunca registrar PIN/tokens; un perfil no es una persona autenticada; no introducir «gana la posición más alta»; no claimar validación en Smart TV físico si solo hubo navegador simulado. Tras cambios: `novaplay-validation`.

## Fase 6 — validación de perfiles y PIN
- **PIN**: crear/cambiar/confirmar usa el diálogo `usePinDialog` (teclado numérico `PinPad`, funciona con mando, teclado físico y táctil). Nunca `window.prompt`. Cambiar o quitar un PIN exige el PIN actual (validado en el backend); hay bloqueo temporal (`PIN_LOCKED`, 429) tras intentos fallidos. No reduzcas estos controles para facilitar la navegación.
- **Validación en dos dispositivos** (servidor aislado, `DATA_DIR` de prueba, nunca producción): crea dos perfiles; con dos `deviceId` del mismo perfil comprueba favoritos y progreso A→B y B→A (`marcar visto`, `no visto`, `reiniciar`), que otro perfil no ve nada, que sin token la API responde 401 y que el PIN incorrecto/bloqueado se rechaza.
- El progreso de series/temporadas y las **recomendaciones** se calculan en el cliente a partir del perfil activo (`lib/recommend.ts`, `lib/homeRows.ts`): sin historial no hay personalización (se muestra descubrimiento general).
- Los archivos vacíos no cuentan en el denominador del progreso (`availableEpisodeCount`).
- Nunca imprimas PIN ni tokens en informes o registros.

## Películas (Fase 7)
Favoritos de película usan el `id` de película como `seriesId`; progreso/historial usan `mediaId` como `episodeId`. `seriesExists` acepta IDs de película. Sin cambios de esquema SQLite. Verificar aislamiento entre perfiles y reanudación entre dispositivos también con películas.

## Connect y origen del cliente
El token de perfil y el de dispositivo (NovaPlay Connect) viven en `localStorage`, **ligado al origen `http://IP:3000`**: si la IP del servidor cambia, el cliente (TV/WebView) pierde perfil y vinculación y hay que volver a vincular. Aconseja reserva DHCP o un nombre estable antes de diagnosticar «se me perdió el perfil en la TV». Ver `docs/control-center/TV-DISCOVERY.md` §11 y `CONNECT.md`.
