# Configuración de NovaPlay

NovaPlay se configura con variables de entorno. Se leen de `.env` (en la raíz del proyecto), con la plantilla
[`.env.example`](../.env.example). `setup.sh` crea `.env` solo si no existe; nunca lo sobrescribe.

**Nunca** subas `.env`, `data/`, `media/` ni tokens al repositorio. `.gitignore` ya los excluye.

Tras cambiar `.env`, **reinicia el servidor** (Ctrl+C y `./start.sh`). Los cambios no se aplican en caliente.

## Variables principales

| Variable | Por defecto | Descripción |
|---|---|---|
| `PORT` | `3000` | Puerto HTTP. La interfaz, la API y el streaming usan este puerto. |
| `HOST` | `0.0.0.0` | `0.0.0.0` acepta la red local (TV, móvil). `127.0.0.1` solo este equipo. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` o `error`. |
| `MEDIA_ROOT` | `./media/serie` | Carpeta de **series**. Puede estar en un disco externo (ruta absoluta). |
| `MOVIES_ROOT` | `peliculas` junto a `MEDIA_ROOT` | Carpeta de **películas**. |
| `SCAN_INTERVAL_SECONDS` | `60` | Cada cuántos segundos se busca contenido nuevo. `0` = solo al escanear a mano. |
| `DATA_DIR` | `./data` | Base de datos, perfiles, caché, logs y copias. |
| `FFMPEG_PATH`, `FFPROBE_PATH` | (buscar en `PATH`) | Rutas explícitas si FFmpeg no está en el `PATH`. |
| `PLAYBACK_CACHE_MAX_GB` | ver `.env.example` | Tamaño máximo de la caché de reproducción (transcodificaciones). |
| `ADMIN_PASSWORD_HASH` | (vacío) | Hash del acceso de administrador. Normalmente se gestiona desde el asistente o con `npm run admin:set-password`. |
| `TMDB_READ_ACCESS_TOKEN` | (vacío) | Token de TMDB. Opcional. Ver [TMDB](#tmdb-opcional). |

Las variables de retención (`RETENTION_*`), de concurrencia (`MEDIA_JOB_CONCURRENCY`, `PLAYBACK_CONCURRENCY`) y de sesión
(`ADMIN_IDLE_MINUTES`, `SESSION_TIMEOUT_SECONDS`) están documentadas con su valor por defecto en `.env.example`.

## Carpetas de medios

```
MEDIA_ROOT=/Volumes/Peliculas/series          # ejemplo: disco externo (macOS)
MOVIES_ROOT=/Volumes/Peliculas/peliculas      # opcional
```

- Las rutas relativas se resuelven desde la raíz del proyecto.
- Si el disco externo no está montado, NovaPlay no ve el contenido hasta que vuelva a estar disponible. No se borra nada.
- **Nunca** apuntes a una carpeta que contenga solo copias de trabajo que quieras modificar: NovaPlay no modifica tus vídeos, pero sí
  puede reorganizar carpetas si lo pides explícitamente (`scripts/reorganize-series.mjs`, con simulación por defecto).

## Acceso de administrador

Protege el Control Center (`/admin`).

- **Primera instalación:** el asistente te pide la contraseña (mínimo 12 caracteres, sin patrones triviales).
  Solo se acepta desde el propio equipo (`localhost`), para que nadie de la red la cree antes que tú.
- **Después:** `npm run admin:set-password` (pide la contraseña en la terminal, sin eco). Se guarda como hash scrypt en `data/admin.json` (permisos 0600).
- **Desactivar:** `npm run admin:set-password -w backend -- --remove` (quita `data/admin.json`; el Control Center deja de estar protegido).
- El Control Center tiene caducidad por inactividad (`ADMIN_IDLE_MINUTES`) y límite de intentos fallidos.

## Perfiles

Los perfiles no son cuentas: separan favoritos y progreso. Se crean en el asistente o en la pantalla de perfiles. Un PIN es opcional.
Ver [`control-center/PROFILES.md`](control-center/PROFILES.md).

## TMDB (opcional)

TMDB solo se usa para **descargar carátulas y metadatos una vez**. Todo lo demás funciona sin Internet.

1. Crea una cuenta gratuita en themoviedb.org.
2. Ve a Ajustes → API y copia el **API Read Access Token** (el token largo, no la clave API corta).
3. Ponlo en `.env`:
   ```
   TMDB_READ_ACCESS_TOKEN=<tu-token>
   ```
4. Reinicia el servidor. En el Control Center, la sección de carátulas de TMDB (`/admin/artwork-tmdb`) muestra el estado y permite la búsqueda masiva en dos pasos.

Atribución y uso: [`control-center/TMDB-ARTWORK.md`](control-center/TMDB-ARTWORK.md). NovaPlay nunca muestra el token ni lo registra.

Sin token, NovaPlay usa carátulas locales (`poster.jpg`, `backdrop.jpg`) o generadas desde fotogramas con FFmpeg.

## FFmpeg

- Sin FFmpeg: catálogo y streaming de archivos compatibles funcionan; faltan miniaturas, duración y transcodificación.
- Con FFmpeg en una ruta no estándar: `FFMPEG_PATH=/ruta/ffmpeg` y `FFPROBE_PATH=/ruta/ffprobe`.
- Estado: Control Center → Sistema, o `GET /api/health` / `GET /api/library` (`ffmpegAvailable`).

## Red, TV y móviles

- La TV y los móviles acceden con `http://<IP-del-servidor>:<PORT>`. Consulta la IP en el asistente o en la consola al arrancar.
- Con `HOST=0.0.0.0` (por defecto) el servidor acepta la red local. **No** abras el puerto en el router.
- La aplicación de Android TV ([`NOVAPLAY-TV.md`](control-center/NOVAPLAY-TV.md)) usa mDNS en macOS. En otros sistemas, introduce la IP.
- NovaPlay Connect (vincular el televisor con un QR y controlarlo desde el móvil): [`control-center/CONNECT.md`](control-center/CONNECT.md).

## Seguridad

- NovaPlay está pensado para una red doméstica de confianza. No lo expongas a Internet.
- Las rutas administrativas (`/api/admin/*`) requieren sesión y token CSRF. El origen de las peticiones se valida.
- Nunca imprimas ni guardes en el repositorio: contraseñas, `ADMIN_PASSWORD_HASH`, `TMDB_READ_ACCESS_TOKEN`, PIN de perfiles,
  tokens de dispositivo ni claves de firma de Android (`keystore.properties`).

## Android TV: firma de la APK

La compilación de depuración no necesita claves propias. Para una APK de publicación, define la firma en `android-tv/keystore.properties`
(ignorado por Git) o en las variables `NOVAPLAY_KEYSTORE`, `NOVAPLAY_KEYSTORE_PASSWORD`, `NOVAPLAY_KEY_ALIAS` y `NOVAPLAY_KEY_PASSWORD`.
Ver [`.env.example`](../.env.example) y [`NOVAPLAY-TV.md`](control-center/NOVAPLAY-TV.md).
