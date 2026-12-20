#!/usr/bin/env bash
# Instala NovaPlay TV en UN dispositivo ADB concreto. Solo con autorización expresa del usuario.
#   scripts/tv-install.sh <serial|IP:PUERTO> --yes
# - Nunca elige dispositivo: el serial es obligatorio y debe estar listado como "device".
# - Solo instala/actualiza com.novaplay.tv (adb install -r). No desinstala ni toca otras apps.
set -euo pipefail
source "$(dirname "$0")/tv-env.sh"; need adb
SERIAL="${1:-}"; CONFIRM="${2:-}"
[ -n "$SERIAL" ] || { echo "Uso: $0 <serial|IP:PUERTO> --yes   (ver scripts/tv-discover.sh)"; exit 2; }
[ -f "$APK" ] || { echo "No existe la APK. Ejecuta scripts/tv-build.sh"; exit 1; }
STATE="$(adb devices | awk -v s="$SERIAL" '$1==s{print $2}')"
[ "$STATE" = "device" ] || { echo "'$SERIAL' no aparece como dispositivo autorizado (estado: ${STATE:-no listado})."; exit 1; }
MODEL="$(adb -s "$SERIAL" shell getprop ro.product.model | tr -d '\r')"
echo "Destino: $SERIAL · modelo: $MODEL"
[ "$CONFIRM" = "--yes" ] || { echo "Falta --yes (confirmación explícita). No se instaló nada."; exit 3; }
adb -s "$SERIAL" install -r "$APK"
adb -s "$SERIAL" shell pm list packages "$PKG"
