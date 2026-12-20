#!/usr/bin/env bash
# Logs filtrados de NovaPlay TV de un dispositivo ADB concreto (solo lectura).
#   scripts/tv-logs.sh <serial|IP:PUERTO> [-d]     (-d = volcar y salir)
set -euo pipefail
source "$(dirname "$0")/tv-env.sh"; need adb
SERIAL="${1:-}"; [ -n "$SERIAL" ] || { echo "Uso: $0 <serial|IP:PUERTO> [-d]"; exit 2; }
PID="$(adb -s "$SERIAL" shell pidof "$PKG" | tr -d '\r' || true)"
if [ -n "$PID" ]; then adb -s "$SERIAL" logcat ${2:-} --pid="$PID" -v time
else echo "NovaPlay TV no está en ejecución; mostrando solo etiquetas de la app."; adb -s "$SERIAL" logcat ${2:-} -v time NovaPlayTV:V chromium:W AndroidRuntime:E '*:S'; fi
