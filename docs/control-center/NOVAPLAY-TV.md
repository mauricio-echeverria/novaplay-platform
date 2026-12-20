# NovaPlay TV — APK para Android TV / Google TV (v1.0.0)

APK nativa mínima (Kotlin + `WebView`) que abre NovaPlay desde el menú de aplicaciones del Chromecast con Google TV, **encuentra sola el servidor por mDNS** y reutiliza el frontend web, el reproductor, los perfiles y NovaPlay Connect sin duplicar nada. Proyecto en [`android-tv/`](../../android-tv/) (independiente del frontend React).

> Estado: **APK instalada en el Chromecast «Televisor de ejemplo» (2026-12-16) y validada por el usuario («funciona perfecto»; abre, reproduce series).** El detalle punto a punto del §13 no se registró; reinicio del servidor y cambio de IP reales sin probar.

## 1. Arquitectura
```
android-tv/app/src/main/java/com/novaplay/tv/
  MainActivity.kt       pantalla inicial: guardado → mDNS → selector → configuración manual; estados
  WebActivity.kt        WebView restringida, Atrás, pantalla completa, reconexión, ciclo de vida
  SettingsActivity.kt   ajustes nativos con mando + Diagnostics
  UrlPolicy.kt          validación de URL (solo red local) + NavPolicy (navegación restringida)
  ServerValidator.kt    valida /api/health (app=novaplay), Backoff, FoundList
  ServerStore.kt        servidor autorizado (SharedPreferences: solo URL + nombre; ningún token)
  Net.kt                HTTP mínimo, NsdDiscovery (NsdManager `_novaplay._tcp`), AppState
  Ui.kt                 widgets nativos con la identidad NovaPlay y foco siempre visible
```
Flujo: `MainActivity` → (servidor guardado válido) → `WebActivity` → `http://IP:3000`. Sin servidor guardado o si no responde: descubrimiento mDNS (8 s), validación de cada servicio con `/api/health`, selector, y al elegir se **recuerda** el servidor. La WebView añade ` NovaPlayTV/1.0.0` al User-Agent.

## 2. Requisitos y dependencias
- **Compilar:** JDK 17 (`brew install openjdk@17`), Android SDK de línea de comandos (`brew install --cask android-commandlinetools`) con `platform-tools`, `platforms;android-34`, `build-tools;34.0.0`. Gradle 8.10.2 vía wrapper (`android-tv/gradlew`; `brew install gradle` solo se usó para generarlo). Versiones: AGP 8.7.3, Kotlin 2.0.21, minSdk 26, targetSdk/compileSdk 34. Todo documentado en `scripts/tv-env.sh`.
- **Dependencias de la app: ninguna** (solo plataforma Android + stdlib Kotlin). Pruebas: `junit:junit:4.13.2`. Sin Firebase/Cloud/Capacitor/Cordova/Flutter/React Native.
- Emulador opcional para pruebas (`system-images;android-34;google-tv;arm64-v8a`, AVD `novaplay_tv`, 1920×1080): ~9 GB entre SDK e imagen.

## 3. Build
```bash
scripts/tv-build.sh          # pruebas unitarias + APK debug + verificación (manifest, firma, SHA-256)
scripts/tv-build.sh --fast   # solo assembleDebug
```
APK real: `android-tv/app/build/outputs/apk/debug/app-debug.apk` (≈1,0 MB, `com.novaplay.tv`, versionName 1.0.0 / versionCode 1, minSdk 26, sin código nativo → sin dependencia de ABI, firma *Android Debug*). SHA-256 y tamaño actuales: ver `progress.json → novaplayTv.apk`.
**Release:** `buildTypes.release` activa minify y lee la firma de `android-tv/keystore.properties` (ignorado) o de `NOVAPLAY_KEYSTORE`, `NOVAPLAY_KEYSTORE_PASSWORD`, `NOVAPLAY_KEY_ALIAS`, `NOVAPLAY_KEY_PASSWORD`. Nunca hay contraseñas en el código; no se publica en Google Play ni en Internet.

## 4. Instalación en el Chromecast (ADB) — requiere tu autorización
No se ha instalado nada. Pasos (los dos primeros los haces tú con el mando):
1. **Opciones de desarrollador:** Ajustes → Sistema → Acerca de → pulsa 7 veces «Compilación». Luego Ajustes → Sistema → Opciones de desarrollador → activa **Depuración inalámbrica** (o «Depuración USB/ADB»). Desactívala al terminar.
2. En «Depuración inalámbrica» → **Vincular dispositivo con código de vinculación**: la TV muestra `IP:PUERTO_DE_VINCULACIÓN` y un código de 6 dígitos (puerto distinto del de conexión).
3. En el Mac: `export PATH=/opt/homebrew/share/android-commandlinetools/platform-tools:$PATH`
   `adb pair IP:PUERTO_DE_VINCULACIÓN` (escribe el código que muestra la TV; no se puede omitir).
4. `adb connect IP:PUERTO_DE_CONEXIÓN` (el que aparece en la pantalla principal de Depuración inalámbrica) y `adb devices -l` (debe figurar como `device`).
5. `scripts/tv-discover.sh` (solo lectura) y `scripts/tv-install.sh IP:PUERTO_DE_CONEXIÓN --yes`. El script exige el serial, comprueba que está autorizado, muestra el modelo y **solo** hace `adb install -r` de `com.novaplay.tv`.
6. Logs: `scripts/tv-logs.sh IP:PUERTO [-d]`. **Desinstalar:** `adb -s <serial> uninstall com.novaplay.tv`. **Actualizar:** repetir `tv-build.sh` + `tv-install.sh` (`-r` conserva datos).
No instalar con el Chromecast reproduciendo; no se toca ninguna otra app.

## 5. Descubrimiento mDNS
El servidor anuncia `_novaplay._tcp` (`backend/src/network/mdns.ts`, `dns-sd -R`, TXT `path=/`, `app=novaplay`; `MDNS=off` lo desactiva). La APK usa `NsdManager` + `MulticastLock`, resuelve de uno en uno, y **valida cada servicio**: `GET /api/health` debe devolver `{"status":"ok","app":"novaplay"}`. Servidores anteriores a esa marca solo se aceptan en modo «compatible» (`status ok` + `uptimeSeconds` + portada con «NovaPlay»). **No se confía en el nombre anunciado.** No hay escaneo de puertos ni de IPs. Con varios servidores se muestra un selector; la elección del usuario es la autorización y se guarda. Un servidor guardado que responde se abre directamente; si no responde, se busca de nuevo (nunca se cambia solo a otro servidor).
*Verificado en emulador:* el NSD de Android encontró el servidor real `192.168.1.16:3000` y lo validó.

## 6. Configuración manual
`http://novaplay.local:3000`, `192.168.1.20` (puerto 3000 por defecto), nombre sin dominio o IP privada. **Rechaza** IPs públicas, dominios de Internet, otros esquemas (`ftp`, `file`, `javascript`), credenciales, rutas y puertos fuera de rango. Se prueba contra `/api/health` antes de guardar; se puede cambiar u olvidar desde Ajustes.

## 7. Dirección dinámica y almacenamiento web (limitación importante)
`localStorage`, cookies y tokens de la WebView están **atados al origen** (`http://IP:3000`). Si la IP del Mac cambia: el servidor guardado deja de responder → la APK busca por mDNS y presenta el servidor en la nueva IP → al elegirlo **el origen cambia**, de modo que habrá que **elegir perfil de nuevo y volver a vincular el televisor** (QR). **No se copian tokens entre orígenes** (no se pueden verificar). Mitigación recomendada: **reserva DHCP** del Mac en el router (no modificada por mí) y desactivar «Dirección Wi-Fi privada» para esa red. Un `novaplay.local` estable no ayuda a la WebView de Android (no resuelve mDNS con `getaddrinfo`).

## 8. WebView y seguridad
JS, DOM Storage y cookies habilitados; `mediaPlaybackRequiresUserGesture=false` (autoplay autorizado para reproducción remota); `allowFileAccess/ContentAccess=false`; sin puente `addJavascriptInterface`; sin ventanas múltiples; contenido mixto bloqueado; **`onReceivedSslError` siempre cancela** (nunca se ignoran certificados); depuración WebView solo si la APK es debuggable (nunca en release); permisos de cámara/micrófono denegados. Navegación restringida al origen autorizado (`NavPolicy`; el resto se bloquea y se registra sin URL completa). Permisos Android: `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE` (sin ubicación, cámara, micrófono, contactos ni almacenamiento). `allowBackup=false`.
**HTTP local:** `usesCleartextTraffic=true` y `network_security_config` con texto claro permitido (Android no admite CIDR); la restricción a hosts de LAN la aplica `UrlPolicy`. El tráfico de la red doméstica **no está cifrado** (ver CONNECT.md): no se considera la LAN completamente confiable; sin acceso remoto desde Internet. Ningún token/PIN se guarda ni se registra en la APK (solo URL y nombre).

## 9. Mando y pantalla completa
El D-pad, OK y las teclas multimedia llegan a la WebView y las procesa el sistema de foco existente de NovaPlay (`spatialNav`, `VideoPlayer`): **no se reenvían desde Android** (sin doble procesamiento). **Atrás** (la única tecla interceptada): 1) sale de pantalla completa (`onHideCustomView`); 2) si hay superposición de error, pide confirmar salida; 3) en la portada `/` sin diálogo → menú «¿Salir de NovaPlay?» (Seguir viendo / Ajustes / Salir); 4) en cualquier otro caso envía `Escape` a la página (cierra menús, sale del reproductor, vuelve). Nunca cierra la app durante la reproducción. Pantalla completa real con `WebChromeClient.onShowCustomView`, modo inmersivo y `FLAG_KEEP_SCREEN_ON` **solo mientras haya un `<video>` reproduciéndose** (sondeo cada 5 s); al pausar la actividad se pausa el vídeo y se libera el flag.

## 10. Reconexión
Comprobación de `/api/health` cada 15 s y al volver la red (`NetworkCallback`). Un fallo suelto no hace nada; desde el segundo se muestra «Reconectando con NovaPlay…» con backoff 2-4-8-16-30 s (máx. 8 intentos), luego «NovaPlay no está disponible» con Reintentar / Buscar servidor / Ajustes. Si la página sigue viva **no se recarga** (el SSE de Connect se reconecta solo y la reproducción/progreso no se tocan); solo se recarga si la página principal no llegó a cargar. Sin bucles infinitos de recarga. `onRenderProcessGone` recrea la WebView.

## 11. Integración Connect y Control Center
Reutiliza NovaPlay Connect sin cambios (QR, SSE+POST, perfil, comandos, revocación). El servidor ahora identifica la APK: `parseUserAgent` → `{type:'tv', browser:'NovaPlay TV', os:'Android'}` (probado), así que Sesiones y el nombre de vinculación («Televisor (NovaPlay TV)») la distinguen del navegador genérico; el Chromecast sigue clasificándose como TV. `frontend/src/lib/device.ts` reconoce `Chromecast|Google TV|NovaPlayTV` para activar la interfaz TV. **Primera vinculación:** al ser otra app (almacenamiento distinto del WebView anterior), el televisor aparecerá como dispositivo nuevo; hay que vincularlo una vez y revocar el antiguo en Perfil → Mis dispositivos. **Activación en producción:** `app` en `/api/health`, el UA y `device.ts` requieren reiniciar el servidor / reconstruir el frontend (lo hace el usuario; la APK funciona sin ello gracias al modo compatible).

## 12. Pruebas
- **Gradle unitarias (16):** URL (válidas/inválidas/Internet), navegación restringida, validador `/api/health` (app, legacy, errores), backoff, fusión de servicios descubiertos, persistencia/descarte del servidor guardado (sin tokens). `./gradlew :app:testDebugUnitTest`.
- **Backend 295 y frontend 86** (nuevas: UA «NovaPlay TV», `app` en health, UA Chromecast/NovaPlayTV en `detectTv`). typecheck limpio.
- **Emulador Google TV (Android 14, WebView 113, 1920×1080), servidor aislado:** instalación, icono leanback, descubrimiento mDNS real, validación, configuración manual con teclado en pantalla, carga de la WebView, perfil con D-pad, Atrás→menú de salida, reproducción de un episodio (vídeo+subtítulos), tecla multimedia pausa, `FLAG_KEEP_SCREEN_ON` activo reproduciendo, Atrás sale del reproductor y guarda progreso, caída del servidor → superposición con backoff → recuperación sola, reapertura sin repetir configuración (servidor y perfil persisten), UA→`tv|NovaPlay TV`. Capturas: `docs/control-center/screens-novaplay-tv/`.
- **No automatizado** (requieren dispositivo real): ciclo de vida con suspensión del Chromecast, cambio de IP real, eventos del mando físico, HEVC/MKV real, Connect de extremo a extremo con iPhone.

## 13. Validación física (parcial: el usuario confirmó el 2026-12-16 que la APK instalada funciona en el Chromecast; faltan los puntos sin desglosar)
1 NovaPlay aparece en Google TV · 2 inicia · 3 descubre el servidor · 4 sin escribir la IP · 5 elijo perfil · 6 navego con el mando · 7 episodio · 8 película · 9 QR desde iPhone · 10 envío al Chromecast · 11 pausa remota · 12 recupero progreso · 13 cierro y reabro (conserva configuración) · 14 reinicio controlado del servidor (reconexión) — hecho por el usuario con el Chromecast libre.

## 14. Diagnóstico
Ajustes → «Diagnóstico de conexión» (red, servidor, latencia, identificación). `scripts/tv-logs.sh`. Etiqueta de log `NovaPlayTV`. Si no aparece el servidor: ¿mismo segmento Wi-Fi/VLAN? (mDNS no cruza routers), ¿`MDNS=off`?, probar «Configuración manual».

## 15. Limitaciones conocidas
Origen atado a la IP (§7); sin reproductor nativo (Media3 queda como evolución); códecs según el WebView del Chromecast (el motor de compatibilidad del backend adapta); el WebView del emulador (113) es anterior al del Chromecast (159); «Cerrar sesión» borra perfil y vinculación locales pero no revoca el dispositivo en el servidor; HTTP sin cifrar; la APK debug está firmada con la clave de depuración.
