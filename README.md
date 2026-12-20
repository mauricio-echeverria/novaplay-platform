# NovaPlay

NovaPlay es una plataforma de streaming multimedia autohospedada para películas, series y anime, con soporte para Android TV, perfiles sincronizados, reproducción remota, detección inteligente de intros y un panel de administración centralizado.

Plataforma de streaming **privada y local** para ver tus series y películas desde tu ordenador, tu móvil, tu tablet y tu Smart TV.
Interfaz propia (React) y backend propio (Express + FFmpeg). No depende de Jellyfin, Plex ni Kodi, y funciona sin Internet.

> Tus vídeos se leen desde una carpeta local y **nunca se modifican**. Los datos (perfiles, progreso, favoritos, caché) viven en `data/`.

## Quick Start

```bash
git clone https://github.com/<tu-usuario>/novaplay-platform.git
cd novaplay-platform
./setup.sh      # requisitos, .env, carpetas, dependencias (lockfile), base de datos y compilación
./start.sh      # arranca el servidor
```

Abre **http://localhost:3000**. En la primera instalación, el asistente te guía por el acceso de administrador, el primer perfil,
el escaneo de la biblioteca y las direcciones para tu Smart TV y tu móvil.

Requisitos: **Node.js 22.13+** y **FFmpeg** (recomendado). Guías completas: [Instalación](docs/INSTALLATION.md) ·
[Biblioteca](docs/LIBRARY-ONBOARDING.md) · [Configuración](docs/CONFIGURATION.md).

## Características

- **Catálogo de series y películas** construido a partir de tus carpetas, con temporadas, episodios, metadatos, carátulas y búsqueda por títulos alternativos.
- **Reproductor** con reanudación de progreso, salto automático de intro, resumen y créditos (Smart Skip), siguiente episodio con cuenta atrás y modo ambiente.
- **Adaptación automática** de contenido: *Direct Play*, remux, cambio de audio o transcodificación con FFmpeg solo cuando hace falta.
- **Perfiles** con favoritos, historial y sincronización entre dispositivos.
- **NovaPlay Connect**: vincula un televisor con un código QR y controla la reproducción desde el móvil.
- **NovaPlay TV**: aplicación Android TV / Google TV que abre NovaPlay desde el menú del dispositivo y encuentra el servidor en la red local.
- **Control Center** (`/admin`): biblioteca, integridad de archivos, metadatos, carátulas, salud del sistema, streaming, Smart Skip y copias de seguridad.
- **Carátulas** locales o descargadas una vez desde TMDB (opcional), con procedencia registrada.

## Capturas

| Inicio | Ficha de serie | Selector de perfil |
|---|---|---|
| ![Inicio](docs/screenshots/inicio.png) | ![Ficha de serie](docs/screenshots/ficha-serie.png) | ![Selector de perfil](docs/screenshots/selector-perfil.png) |

Capturas tomadas con un servidor aislado y datos de ejemplo.

## Arquitectura

```
frontend/   React + Vite + Tailwind   →  interfaz de usuario (compilada y servida por el backend)
backend/    Express 5 + node:sqlite   →  API, streaming HTTP Range, FFmpeg, escáner, Control Center
android-tv/ Kotlin + WebView          →  aplicación Android TV (com.novaplay.tv)
scripts/    Utilidades de mantenimiento, auditoría y diagnóstico
docs/       Documentación técnica y de operación (Control Center)
```

El servidor sirve la API, el streaming y la interfaz en un único puerto (por defecto `3000`).

## Tecnologías

Node.js, TypeScript, Express 5, SQLite (`node:sqlite`), FFmpeg / FFprobe, sharp, React, Vite, Tailwind CSS, Vitest, Supertest, Kotlin y Gradle (Android TV).

## Requisitos

- Node.js 22.13 o superior y npm (usa `node:sqlite`, integrado en Node).
- **FFmpeg y FFprobe** (recomendado): miniaturas, datos técnicos (duración, resolución, códecs) y carátulas generadas desde fotogramas.
  En macOS: `brew install ffmpeg`. Sin ellos NovaPlay sigue funcionando, pero sin miniaturas ni datos técnicos; el servidor lo avisa al arrancar.
- Para la aplicación de TV: Android SDK (Build Tools 34) y JDK compatibles con Gradle. Ver [`android-tv/`](android-tv/).

## Instalación rápida

Ver [Quick Start](#quick-start) arriba. Equivalente manual: `npm ci`, `cp .env.example .env`, `npm run db:init -w backend`, `npm run build` y `npm start`.

`./start.sh` instala lo necesario si falta, compila si hay cambios y arranca el servidor sin que el equipo entre en suspensión.
`./start.sh --dev` arranca en modo desarrollo.

## Configuración

Toda la configuración se hace con variables de entorno (archivo `.env`, plantilla en [`.env.example`](.env.example)).
Las principales:

| Variable | Descripción |
|---|---|
| `PORT`, `HOST` | Puerto (por defecto `3000`) y dirección de escucha. |
| `MEDIA_ROOT` | Carpeta de series (por defecto `./media/serie`). |
| `MOVIES_ROOT` | Carpeta de películas (por defecto, `peliculas` junto a la de series). |
| `DATA_DIR` | Carpeta de datos de la aplicación (base de datos, perfiles, caché). |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Rutas de FFmpeg y FFprobe si no están en el `PATH`. |
| `ADMIN_PASSWORD_HASH` | Hash de la contraseña del Control Center. Se genera con `npm run admin:set-password`. |
| `TMDB_READ_ACCESS_TOKEN` | Token de lectura de TMDB (opcional, solo para descargar carátulas una vez). |

Nunca subas `.env`, `data/`, `media/` ni contraseñas o tokens al repositorio.

## Uso de la biblioteca

1. Coloca tus series en `media/serie/<Serie>/` (con temporadas `Season NN/` y episodios `SxxEyy`) y tus películas en `media/peliculas/<Título (Año)>/`.
2. Abre NovaPlay en el navegador o en la TV. El escáner detecta los cambios automáticamente.
3. Revisa la biblioteca y la integridad desde el Control Center (`/admin`).

Scripts útiles (desde la raíz):

```bash
node scripts/library-audit.mjs          # auditoría de estructura, metadatos e imágenes (solo lectura)
node scripts/organize-movies.mjs        # propuesta de organización de películas (dry-run por defecto)
node scripts/reorganize-series.mjs      # reorganización de series (dry-run por defecto, --apply con revisión)
node scripts/episode-metadata.mjs status
```

## Desarrollo y pruebas

```bash
npm run dev          # backend y frontend con recarga en caliente
npm run typecheck    # comprobación de tipos
npm test             # pruebas del backend y del frontend
npm run build        # compila frontend y backend
```

Las pruebas de sistema se ejecutan contra una copia aislada del servidor (otro puerto y otra `DATA_DIR`).

## NovaPlay TV (Android TV / Google TV)

La aplicación (`android-tv/`) es un contenedor WebView sin dependencias de runtime que:

- Aparece en el menú de aplicaciones del dispositivo.
- Encuentra el servidor en la red local por mDNS (`_novaplay._tcp`).
- No guarda tokens y solo navega dentro del origen autorizado de la red local.

Compilar y verificar sin instalar nada: `scripts/tv-build.sh`. La instalación en un dispositivo (`scripts/tv-install.sh`) requiere depuración inalámbrica activada por el propietario del dispositivo.

## Smart Skip y Cinema Experience

- **Smart Skip** detecta intros, resúmenes y créditos comparando la huella de audio entre episodios. Las detecciones quedan pendientes hasta que se aprueban en `/admin/smart-skip`.
- **Siguiente episodio** con cuenta atrás y **modo ambiente** por dispositivo.

Detalle en [`docs/control-center/CINEMA-EXPERIENCE.md`](docs/control-center/CINEMA-EXPERIENCE.md).

## Control Center

Disponible en `/admin` tras definir la contraseña con `npm run admin:set-password`. Incluye biblioteca, integridad, metadatos, carátulas, streaming, Smart Skip, dispositivos y sistema. Las sesiones caducan por inactividad y todas las acciones quedan auditadas.

## Documentación

- [`docs/INSTALLATION.md`](docs/INSTALLATION.md): instalación limpia en macOS y Ubuntu, actualización y solución de problemas.
- [`docs/LIBRARY-ONBOARDING.md`](docs/LIBRARY-ONBOARDING.md): estructura de series y películas, con Claude Code o sin él.
- [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md): variables, administrador, TMDB, FFmpeg, red y Android TV.
- [`AGENTS.md`](AGENTS.md) y [`CLAUDE.md`](CLAUDE.md): reglas de trabajo del proyecto.
- [`docs/control-center/`](docs/control-center/): diseño, operación, seguridad y estado del plan.
  - [`CONNECT.md`](docs/control-center/CONNECT.md) · [`PROFILES.md`](docs/control-center/PROFILES.md) · [`TMDB-ARTWORK.md`](docs/control-center/TMDB-ARTWORK.md) · [`STREAMING-RELIABILITY.md`](docs/control-center/STREAMING-RELIABILITY.md) · [`NOVAPLAY-TV.md`](docs/control-center/NOVAPLAY-TV.md)
- [`.claude/skills/`](.claude/skills/): procedimientos para incorporar series y películas, validar cambios y operar el servidor.

## Privacidad

NovaPlay está pensado para uso doméstico en red local. No envía datos de reproducción a terceros. La única conexión externa opcional es la descarga de carátulas desde TMDB, que se ejecuta una vez y se guarda en local.

## Licencia

Pendiente de definir por el propietario del proyecto.

