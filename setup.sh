#!/usr/bin/env bash
# Preparación de NovaPlay en un equipo nuevo (macOS o Linux). Idempotente: se puede ejecutar varias veces.
#   · No instala software global ni pide permisos de administrador.
#   · No sobrescribe .env, base de datos, bibliotecas ni configuraciones existentes.
#   · Usa package-lock.json (npm ci) y no toca media/ ni el contenido de data/.
# Uso: ./setup.sh            (verifica, prepara y compila)
#      ./setup.sh --check    (solo verifica requisitos, no cambia nada)
set -euo pipefail
cd "$(dirname "$0")"

CHECK_ONLY=0
[ "${1:-}" = "--check" ] && CHECK_ONLY=1
MIN_NODE="22.13"

say()  { printf '%s\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*"; }
fail() { printf '  ✗ %s\n' "$*" >&2; FAILED=1; }
FAILED=0

# ── 1. Sistema operativo ─────────────────────────────────────────────────────
OS="$(uname -s)"
case "$OS" in
  Darwin) PLATFORM="macOS $(sw_vers -productVersion 2>/dev/null || echo '')" ;;
  Linux)
    DISTRO="$(. /etc/os-release 2>/dev/null && echo "${PRETTY_NAME:-Linux}" || echo Linux)"
    PLATFORM="$DISTRO" ;;
  *) PLATFORM="$OS (no probado)"; warn "Sistema no soportado oficialmente: $OS." ;;
esac
say "NovaPlay · preparación del equipo"
say "Sistema: $PLATFORM ($(uname -m))"

# ── 2. Dependencias ──────────────────────────────────────────────────────────
say ""; say "Requisitos:"
if command -v node >/dev/null 2>&1 && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  ok "Node.js $(node -v) (mínimo $MIN_NODE)"
else
  fail "Node.js >= $MIN_NODE no encontrado$(command -v node >/dev/null 2>&1 && echo " (tienes $(node -v))")."
  case "$OS" in
    Darwin) say "    Instalar: brew install node@22   ·  o con nvm: nvm install 22" ;;
    Linux)  say "    Instalar: con nvm (https://github.com/nvm-sh/nvm): nvm install 22   ·  o el repositorio oficial de Node.js 22" ;;
  esac
fi
if command -v npm >/dev/null 2>&1; then ok "npm $(npm -v)"; else fail "npm no encontrado (se instala junto con Node.js)."; fi

if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  ok "FFmpeg $(ffmpeg -version 2>/dev/null | head -1 | awk '{print $3}')"
else
  warn "FFmpeg/FFprobe no encontrados. NovaPlay funciona sin ellos, pero sin miniaturas, duración ni transcodificación."
  case "$OS" in
    Darwin) say "    Instalar: brew install ffmpeg" ;;
    Linux)  say "    Instalar: sudo apt install ffmpeg   (Ubuntu/Debian)" ;;
  esac
fi
if command -v caffeinate >/dev/null 2>&1; then ok "caffeinate (macOS): el servidor evitará la suspensión"; fi

if [ "$FAILED" -ne 0 ]; then
  say ""; say "Corrige los requisitos marcados con ✗ y vuelve a ejecutar ./setup.sh"; exit 1
fi
if [ "$CHECK_ONLY" -eq 1 ]; then say ""; say "Verificación completa (sin cambios)."; exit 0; fi

# ── 3. Configuración (solo si falta) ─────────────────────────────────────────
say ""; say "Configuración:"
if [ -f .env ]; then
  ok ".env existente: no se modifica"
else
  cp .env.example .env && chmod 600 .env
  ok ".env creado desde .env.example (revísalo: MEDIA_ROOT, PORT)"
fi

# ── 4. Carpetas (sin tocar su contenido) ─────────────────────────────────────
mkdir -p media/serie media/peliculas data/logs data/backups data/generated-artwork data/playback-cache data/tmdb data/thumbnails
ok "Carpetas de biblioteca (media/serie, media/peliculas) y de datos (data/…) listas"

# ── 5. Dependencias (lockfile) ───────────────────────────────────────────────
say ""; say "Dependencias:"
if [ -d node_modules ] && [ ! package-lock.json -nt node_modules ]; then
  ok "node_modules al día: no se reinstala"
else
  npm ci --no-audit --no-fund
  ok "Dependencias instaladas desde package-lock.json"
fi

# ── 6. Base de datos (migraciones existentes, idempotente) ───────────────────
say ""; say "Base de datos:"
npm run --silent db:init -w backend

# ── 7. Compilación ───────────────────────────────────────────────────────────
say ""; say "Compilación:"
BUILD_LOG="$(mktemp "${TMPDIR:-/tmp}/novaplay-build.XXXXXX.log")"
npm run build >"$BUILD_LOG" 2>&1 || { tail -30 "$BUILD_LOG"; fail "La compilación falló (log completo: $BUILD_LOG)."; exit 1; }
rm -f "$BUILD_LOG"
ok "Frontend y backend compilados"

# ── 8. Siguientes pasos ──────────────────────────────────────────────────────
PORT_VALUE="$(grep -E '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 || true)"
say ""
say "Listo. Siguientes pasos:"
say "  1. Copia tus series en media/serie/<Serie>/ y tus películas en media/peliculas/<Título (Año)>/"
say "     (o define MEDIA_ROOT / MOVIES_ROOT en .env para usar otra carpeta, por ejemplo un disco externo)."
say "  2. Arranca el servidor:  ./start.sh"
say "  3. Abre http://localhost:${PORT_VALUE:-3000}  — en la primera instalación aparece el asistente de bienvenida."
