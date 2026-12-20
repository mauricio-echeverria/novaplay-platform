# Entorno común de los scripts tv-*.sh (se carga con `source`). Sin secretos.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Rutas por defecto: Homebrew (macOS Apple Silicon/Intel) o instalación estándar de Linux/macOS. Siempre sobrescribibles.
if [ -z "${JAVA_HOME:-}" ]; then
  for c in /opt/homebrew/opt/openjdk@17 /usr/local/opt/openjdk@17 /usr/lib/jvm/java-17-openjdk-amd64 /usr/lib/jvm/temurin-17-jdk-amd64; do [ -d "$c" ] && { JAVA_HOME="$c"; break; }; done
fi
if [ -z "${ANDROID_HOME:-}" ]; then
  for c in /opt/homebrew/share/android-commandlinetools "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do [ -d "$c" ] && { ANDROID_HOME="$c"; break; }; done
fi
export JAVA_HOME="${JAVA_HOME:-}" ANDROID_HOME="${ANDROID_HOME:-}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
APK="$ROOT/android-tv/app/build/outputs/apk/debug/app-debug.apk"
PKG="com.novaplay.tv"
need() { command -v "$1" >/dev/null 2>&1 || { echo "Falta '$1'. Ver docs/control-center/NOVAPLAY-TV.md (Requisitos)." >&2; exit 1; }; }
