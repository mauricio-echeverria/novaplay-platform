#!/usr/bin/env bash
# Compila y verifica la APK debug de NovaPlay TV (no instala nada, no toca el servidor).
#   scripts/tv-build.sh          -> pruebas unitarias + assembleDebug + verificación
#   scripts/tv-build.sh --fast   -> solo assembleDebug
set -euo pipefail
source "$(dirname "$0")/tv-env.sh"
cd "$ROOT/android-tv"
echo "sdk.dir=$ANDROID_HOME" > local.properties
if [ "${1:-}" != "--fast" ]; then ./gradlew --no-daemon :app:testDebugUnitTest; fi
./gradlew --no-daemon :app:assembleDebug
BT="$ANDROID_HOME/build-tools/34.0.0"
echo "── Verificación ──"
"$BT/aapt2" dump badging "$APK" | grep -E "^package|sdkVersion|targetSdkVersion|leanback-launchable|uses-permission" 
"$BT/apksigner" verify --print-certs "$APK" 2>&1 | grep -E "Signer #1 certificate DN|Verified" || echo "(firma debug de Android)"
echo "Tamaño: $(du -h "$APK" | cut -f1)"; shasum -a 256 "$APK"
echo "Ruta: $APK"
