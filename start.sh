#!/usr/bin/env bash
# Levanta NovaPlay: instala dependencias si faltan, compila si hay cambios y arranca el servidor.
# Uso: ./start.sh            (producción local, un solo puerto)
#      ./start.sh --dev      (desarrollo con recarga)
#      ./start.sh --rebuild  (fuerza la compilación)
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "✗ Node.js no está instalado (se necesita >= 22.13). Instálalo desde https://nodejs.org o ejecuta ./setup.sh" >&2
  exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  echo "✗ Node $(node -v) es demasiado antiguo (se necesita >= 22.13: node:sqlite)." >&2
  exit 1
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
  echo "→ Instalando dependencias desde package-lock.json…"
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install; fi
fi

if [ "${1:-}" = "--dev" ]; then
  exec npm run dev
fi

# Recompila si no hay build, si se pidió, o si algún fuente es más nuevo que el build.
needs_build=0
[ "${1:-}" = "--rebuild" ] && needs_build=1
[ -f frontend/dist/index.html ] && [ -f backend/dist/index.js ] || needs_build=1
if [ "$needs_build" -eq 0 ] && [ -n "$(find frontend/src frontend/index.html backend/src -newer backend/dist/index.js -type f -print -quit)" ]; then
  needs_build=1
fi
if [ "$needs_build" -eq 1 ]; then
  echo "→ Compilando…"
  npm run build
fi

echo "→ Iniciando NovaPlay (Ctrl+C para detener)"
# caffeinate evita que el Mac se suspenda mientras el servidor está activo (solo macOS).
if command -v caffeinate >/dev/null 2>&1; then
  exec caffeinate -i npm start
else
  exec npm start
fi
