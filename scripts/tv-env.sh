# Entorno común de los scripts tv-*.sh (se carga con `source`). Sin secretos.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
APK="$ROOT/android-tv/app/build/outputs/apk/debug/app-debug.apk"
PKG="com.novaplay.tv"
need() { command -v "$1" >/dev/null 2>&1 || { echo "Falta '$1'. Ver docs/control-center/NOVAPLAY-TV.md (Requisitos)." >&2; exit 1; }; }
