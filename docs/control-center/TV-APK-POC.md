> **Actualización 2026-12-16:** la alternativa A se implementó: ver `NOVAPLAY-TV.md` y `android-tv/`. Este documento queda como diseño/justificación.

# NovaPlay TV — POC de aplicación para Google TV (diseño, sin implementar)

Hardware real objetivo: **Chromecast con Google TV (HD)**, Android 14, hoy ejecutando NovaPlay dentro de una app con **WebView Chromium 159** (207 reproducciones, 0 errores). Contexto y evidencia: [TV-DISCOVERY.md](TV-DISCOVERY.md). **No se ha escrito ni instalado nada**; este documento prepara la decisión.

## Alternativas

| | A. Android + WebView (reutiliza el frontend) | B. Nativa Kotlin + Media3 |
|---|---|---|
| Esfuerzo | Bajo (≈ 1 actividad, ~300 líneas) | Alto (reescribir catálogo, perfiles, detalle, búsqueda, Connect, reproductor) |
| Reutiliza | **Todo el frontend**, Connect (SSE + POST), perfiles, motor de reproducción del servidor | Solo la API REST |
| Riesgo | El WebView ya demostró reproducir bien; autoplay/pantalla completa configurables | Duplicar lógica del cliente; mantener dos UIs |
| Ganancia | Icono, pantalla completa real, servidor recordado, descubrimiento, reconexión | Control fino de decodificación (HEVC/AC-3 nativos, ExoPlayer) |
| Veredicto | **Elegida para el POC** | Solo si una medición demuestra una carencia del WebView (p. ej. audio AC-3/DTS que el servidor ya convierte, 4K/HDR) |

## Diseño de la alternativa A

- **Manifiesto:** `category LEANBACK_LAUNCHER` (icono en el menú de apps) + banner 320×180; `uses-feature leanback required=false`, `touchscreen required=false`; `usesCleartextTraffic` limitado a la red local mediante `network_security_config` (NovaPlay es HTTP local; sin servicios externos).
- **WebView:** JS y DOM storage activados; `mediaPlaybackRequiresUserGesture = false` (resuelve el único punto flojo detectado para «enviar al TV»); `onShowCustomView/onHideCustomView` para pantalla completa; `FLAG_KEEP_SCREEN_ON` durante la reproducción; aceleración por hardware; `User-Agent` sin cambios (la clasificación TV ya está corregida en el servidor).
- **Mando:** el frontend ya gestiona foco y teclas; la app reenvía `KeyEvent` al WebView y mapea **Atrás** (`history.back()`, y salir solo desde la pantalla inicial), Play/Pausa y ⏪⏩ (`MEDIA_*`) a eventos de teclado que el reproductor entiende. Se validan con los códigos reales capturados por la página de diagnóstico.
- **Servidor recordado:** `SharedPreferences` (último origen). Orden de resolución: (1) último origen si `/api/health` responde → (2) descubrimiento mDNS `_novaplay._tcp` con `NsdManager` → (3) `novaplay.local` → (4) sondeo de `/api/health` en la /24 (solo como último recurso, solo la LAN, con tope de tiempo) → (5) pantalla de configuración con teclado en pantalla.
- **Descubrimiento:** requiere que el servidor se anuncie (`dns-sd -R NovaPlay _novaplay._tcp local 3000`, proceso hijo sin dependencias). **Implementado y activo (2026-12-16)** en `backend/src/network/mdns.ts` (`MDNS=off` lo desactiva; TXT `path=/`, `app=novaplay`; verificado con `dns-sd -B`). Sin él la APK funciona con (1), (3), (4) y (5).
- **Perfil / Connect / sesiones autorizadas:** se reutiliza el flujo existente (`/pair`, QR, perfiles con PIN). Los tokens viven en `localStorage` del WebView, **atado al origen**: si la IP cambia, se pierden. Mitigaciones en orden: reserva DHCP → origen estable por nombre → origen virtual interceptado (último recurso, ver TV-DISCOVERY §11). La app **no** guarda ni imprime PIN ni tokens.
- **Reconexión:** el cliente web ya reabre SSE solo; la app añade reintento de carga con backoff si el servidor no responde y vuelve a la pantalla de servidor tras N fallos.
- **Sin otro backend, sin Google Play, sin Internet:** APK de depuración firmada con clave local; instalación por ADB (TV-DISCOVERY §13) o sideload manual.

## Requisitos de compilación (no instalados hoy)
JDK 17, Android SDK (platform 34/35 + build-tools) o Android Studio, Gradle wrapper. Un solo módulo `app/` con Kotlin; sin dependencias salvo AndroidX core.

## Plan del POC (cuando lo autorices)
1. Reserva DHCP del Mac y ejecución de la página de diagnóstico en el TV (códigos del mando, `X-Requested-With`, `resuelveNombreLocal`).
2. Esqueleto: actividad + WebView + preferencia de servidor + pantalla de configuración. Instalar por ADB (con tu aprobación).
3. Validar: arranque desde el menú de apps, pantalla completa, mando completo, autoplay, Connect real (plan de TV-DISCOVERY §12), reinicio del servidor de **pruebas** y reconexión.
4. Decidir: ¿suficiente? (mDNS en el servidor ya hecho) ¿Media3 solo para casos puntuales?

## Criterios de éxito
Abrir NovaPlay desde el icono sin escribir nada; tras cambiar la IP del Mac la app lo reencuentra y **no** se pierde la sesión (si la mitigación elegida lo garantiza); 0 errores nuevos de reproducción frente a los 207/0 actuales; todas las teclas del mando operativas.

## Entorno de compilación instalado (2026-12-16, autorizado)
- JDK 17: `brew install openjdk@17` (`JAVA_HOME=/opt/homebrew/opt/openjdk@17`).
- Android SDK (solo línea de comandos): `brew install --cask android-commandlinetools`; raíz `/opt/homebrew/share/android-commandlinetools` con `platform-tools` (adb 1.0.41), `platforms;android-34`, `build-tools;34.0.0`.
- `adb` instalado pero **sin usar**: no hay conexión con el Chromecast (ADB sigue desactivado en el TV; lo activa el usuario en Opciones de desarrollador). Gradle: pendiente.
