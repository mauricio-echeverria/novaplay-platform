# Instalación de NovaPlay

Guía para instalar NovaPlay en un equipo nuevo, desde el repositorio, sin datos previos. Todo se ejecuta en tu equipo; no hace falta Internet
(salvo la descarga opcional de carátulas desde TMDB).

> **Uso previsto:** red doméstica. No expongas NovaPlay a Internet (sin redirección de puertos ni túneles públicos).

## Quick Start

```bash
git clone https://github.com/<tu-usuario>/novaplay-platform.git
cd novaplay-platform
./setup.sh          # verifica requisitos, crea .env y carpetas, instala y compila
# copia tus series y películas (ver docs/LIBRARY-ONBOARDING.md)
./start.sh          # arranca el servidor
```

Abre `http://localhost:3000`. En la primera instalación aparece el asistente de bienvenida: acceso de administrador, primer perfil,
escaneo de la biblioteca y direcciones para otros dispositivos.

## Requisitos mínimos

| Componente | Mínimo | Notas |
|---|---|---|
| Node.js | **22.13** | Se usa `node:sqlite` (integrado). Con Node 20 el backend **no arranca**. Probado con 22.13.1 y 26.5. |
| npm | el que trae Node 22 | Las dependencias se instalan con `npm ci` (lockfile). |
| FFmpeg y FFprobe | recomendado | Miniaturas, duración, códecs, carátulas desde fotogramas y transcodificación. Sin ellos NovaPlay funciona con limitaciones. |
| Espacio | según biblioteca | El código ocupa ~5 MB; la caché de reproducción usa `PLAYBACK_CACHE_MAX_GB`. |
| RAM / CPU | 4 GB / 4 núcleos | Las transcodificaciones son las tareas más pesadas. |

Dependencias **opcionales**:

- **Android TV:** Android SDK (Build Tools 34), JDK 17 y `adb`. Ver [`android-tv/`](../android-tv/) y [`NOVAPLAY-TV.md`](control-center/NOVAPLAY-TV.md).
- **TMDB:** cuenta gratuita de themoviedb.org. Ver [`CONFIGURATION.md`](CONFIGURATION.md#tmdb-opcional).

## Instalación en macOS

Probado en macOS (Apple Silicon).

```bash
# 1. Herramientas (Homebrew)
brew install node@22 ffmpeg
# Si `node -v` no muestra v22.x, añade a tu shell: export PATH="$(brew --prefix node@22)/bin:$PATH"

# 2. Proyecto
git clone https://github.com/<tu-usuario>/novaplay-platform.git
cd novaplay-platform
./setup.sh --check   # solo verifica, no cambia nada
./setup.sh           # prepara todo
./start.sh
```

En macOS, `start.sh` usa `caffeinate` para que el equipo no entre en suspensión mientras el servidor está activo, y el servidor se anuncia
por Bonjour (`_novaplay._tcp`) para la aplicación de Android TV.

## Instalación en Ubuntu / Debian

**No probado en un equipo Ubuntu real** en la validación de esta versión; los pasos siguen la misma ruta técnica que macOS y están
pensados para Ubuntu 22.04 o 24.04 (x86-64 o arm64). Si algo falla, abre un issue con la salida de `./setup.sh --check`.

```bash
# 1. Node.js 22 (con nvm, sin permisos de administrador)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
exec "$SHELL"
nvm install 22 && nvm use 22

# 2. FFmpeg (requiere sudo; lo instalas tú)
sudo apt update && sudo apt install -y ffmpeg

# 3. Proyecto
git clone https://github.com/<tu-usuario>/novaplay-platform.git
cd novaplay-platform
./setup.sh
./start.sh
```

Diferencias en Linux:

- **Sin `caffeinate`:** `start.sh` arranca igual, pero el equipo puede suspenderse; desactiva la suspensión desde el entorno de escritorio.
- **Sin anuncio mDNS:** NovaPlay no se anuncia por Bonjour fuera de macOS. Las TV y los móviles deben usar la **IP del servidor**
  (la muestra el asistente y la consola al arrancar).
- **Métricas:** CPU, memoria y red se leen de `/proc` en Linux; la batería no está disponible.
- **Android TV:** `scripts/tv-discover.sh` usa `dns-sd` (solo macOS). En Linux, `avahi-browse -rt _novaplay._tcp` (paquete `avahi-utils`).

## Instalación en Windows

No soportada en esta versión. WSL2 con Ubuntu puede funcionar siguiendo la sección de Ubuntu; no está probado.

## Comprobar la instalación

```bash
./setup.sh --check                          # requisitos
npm run db:init -w backend                  # esquema de base de datos (idempotente)
curl -s http://localhost:3000/api/health    # {"status":"ok","app":"novaplay",...}
```

## Actualizar

```bash
git pull
./setup.sh          # reinstala solo si cambió package-lock.json, aplica migraciones y compila
# reinicia el servidor (Ctrl+C y ./start.sh)
```

`setup.sh` y `start.sh` no tocan `media/` ni el contenido de `data/`. Las migraciones de la base de datos son aditivas y se aplican una sola vez.

## Limitaciones conocidas

- El asistente muestra las carpetas de medios configuradas, pero **no las cambia**: edita `MEDIA_ROOT` / `MOVIES_ROOT` en `.env` y reinicia.
- El asistente solo se activa con base y biblioteca vacías (ver tabla de solución de problemas).
- Ubuntu y otros Linux: validados por ruta técnica, no en un equipo Ubuntu real.
- El aviso `ExperimentalWarning: SQLite` que muestra Node 22 es informativo.

## Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Node … demasiado antiguo` | Node 20 o anterior | Instala Node 22.13+ (`nvm install 22`). |
| `ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite` | Mismo problema | Igual que el anterior. |
| `FFmpeg/FFprobe no encontrados` | No instalado o fuera del `PATH` | Instala FFmpeg o define `FFMPEG_PATH` y `FFPROBE_PATH` en `.env`. |
| `El puerto 3000 ya está en uso` | Otro proceso (o una instancia anterior) | Cambia `PORT` en `.env` o cierra el otro proceso. |
| La biblioteca aparece vacía | Carpeta incorrecta o archivos sin estructura | Revisa `MEDIA_ROOT` y [`LIBRARY-ONBOARDING.md`](LIBRARY-ONBOARDING.md#estructura). Luego **Escanear biblioteca** en `/admin`. |
| Un episodio no reproduce o carga lento | Códec o contenedor no compatible (p. ej. MKV) | Se convierte al vuelo con FFmpeg; la primera reproducción tarda más. Ver skill `media-compatibility`. |
| La TV no encuentra el servidor | Red distinta o firewall | Usa la IP del servidor (`http://<IP>:3000`) en la TV. Comprueba que el equipo no esté en modo invitado Wi-Fi. |
| `ERR_CONNECTION_REFUSED` desde el móvil | `HOST=127.0.0.1` en `.env` (solo este equipo) | Usa `HOST=0.0.0.0`, que es el valor por defecto, para aceptar la red local. |
| `./setup.sh` falla en `npm ci` | Red o versión de npm | Reintenta; si persiste, borra `node_modules` y vuelve a ejecutarlo. |
| No aparece el asistente de bienvenida | Ya había contenido o acceso admin antes del primer arranque | El asistente solo aparece con biblioteca vacía. Crea el acceso con `npm run admin:set-password -w backend` y el perfil en la pantalla de perfiles. |

Más detalles de configuración: [`CONFIGURATION.md`](CONFIGURATION.md). Copias de seguridad: sección de la misma guía.

## Copias de seguridad y restauración

- **Desde el Control Center** (`/admin` → Ajustes → copia de la aplicación): crea una copia de la aplicación en `data/backups/app-<fecha>` (base de datos,
  perfiles, historial, metadatos y artwork administrativo; **no** incluye vídeos).
- **Base de datos:** `POST /api/admin/db/backup` genera `data/backups/novaplay-<fecha>.db` (copia consistente con SQLite).
- **Verificar y restaurar una copia de la aplicación:**
  ```bash
  node scripts/backup-restore.mjs list
  node scripts/backup-restore.mjs verify data/backups/app-<fecha>
  node scripts/backup-restore.mjs restore data/backups/app-<fecha> --target .        # simulación
  node scripts/backup-restore.mjs restore data/backups/app-<fecha> --target . --apply # con el servidor parado
  ```
  La restauración deja el archivo anterior como `<archivo>.pre-restore`. Para los vídeos, usa tu propia copia de la carpeta de medios.
- Guarda copias de `data/` y de `media/` en otro disco. `data/` contiene perfiles y progreso; `media/` son tus archivos.
