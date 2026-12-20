# TV Discovery — qué hay realmente en la sala (2026-12-16, actualizado tras conceder «Red local»)

Auditoría de **solo lectura**, sin cambiar el estado de ningún dispositivo. Estado de cada capacidad: **SUPPORTED** (comprobado) · **PARTIAL** (comprobado en parte o inferido de evidencia indirecta) · **UNSUPPORTED** (comprobado que no) · **UNVERIFIED** (no se pudo comprobar; no se asume).

## 0. Resumen ejecutivo

1. **El cliente que usa NovaPlay en la TV no es un navegador Hisense: es un Chromecast HD (Google TV) llamado «Televisor de ejemplo», IP `192.168.1.13`.** Los 207 reproductores registrados desde ese equipo (38,4 h, 14,1 GB) llevan el User-Agent `Linux; Android 14; Chromecast HD Build/UTTA.260813.002; wv … Chrome/159` (`wv` = Android WebView, es decir, NovaPlay corre dentro de una app con WebView, no en un navegador completo). En 7 días de registros **no aparece ningún User-Agent de Hisense/VIDAA**. Qué televisor Hisense hay detrás del Chromecast (o si es otro equipo) **no se puede determinar desde la red**: no anuncia ningún servicio mDNS.
2. **Red local ya permitida (segunda ronda).** Con el permiso «Red local» concedido se hicieron lecturas **solo al Chromecast `.13`**: puertos 8008/8009/8443/6466/6467 abiertos; `eureka_info` (nombre «Televisor de ejemplo», protocolo Cast v10); descripción DIAL (`modelName: Chromecast HD`, fabricante Google); SSDP unicast responde como DIAL (sin MediaRenderer DLNA); **ADB desactivado (5555 cerrado) y `adb` no instalado en el Mac**; AirPlay no existe. No se modificó nada ni se interrumpió ninguna reproducción. Siguen sin verificar: HDMI-CEC, emparejamiento de control remoto, la app que abre NovaPlay y las pruebas de Connect en el equipo real (necesitan tu mando).
3. **NovaPlay Connect (SSE + POST)** no necesita adaptaciones por ahora: el WebView es Chromium 159 y el build del frontend apunta a Chrome 80+. Falta **confirmarlo en el equipo real** con la página de diagnóstico (§4), que está lista y servida ahora mismo.
4. **Hallazgos accionables ya con evidencia:** (a) la IP del Mac cambió cuatro veces en una semana (`.16`, `.225`, `.230`), por eso «hay que escribir la IP cada vez»; (b) Session Manager clasificaba el Chromecast como `mobile`: **corregido** en `userAgent.ts` (autorizado, con pruebas); surte efecto tras el próximo reinicio del servidor.

## 1. Identificación

| Dato | Valor | Origen | Estado |
|---|---|---|---|
| Dispositivo | Chromecast HD (Chromecast con Google TV, versión HD) | mDNS `md=Chromecast HD`; UA | SUPPORTED |
| Nombre | «Televisor de ejemplo» | mDNS `fn=Televisor de ejemplo` (`_googlecast`) y nombre de servicio `_androidtvremote2` | SUPPORTED |
| IP local | `192.168.1.13` (IPv4 resuelta por mDNS para ambos nombres de host; también IPv6 link-local) | `dns-sd -G`, tabla `devices` de NovaPlay | SUPPORTED |
| Fabricante | Google | `md=` | SUPPORTED |
| Sistema operativo | Android 14 (Google TV) | UA | SUPPORTED |
| Build / firmware | `UTTA.260813.002` (build Android del UA); versión de firmware de Cast `ve=05` (código del protocolo, no versión comercial) | UA, mDNS | PARTIAL |
| Navegador | Android System WebView, Chromium 158 en el registro más antiguo y 159 en el más reciente (dos `device_id` distintos; el WebView se actualizó) | UA | SUPPORTED |
| Televisor Hisense (modelo exacto, SO VIDAA u otro, firmware) | **No identificado** | no anuncia servicios; ninguna petición suya en los registros | UNVERIFIED |
| Otros equipos de la LAN (no confundir) | `.1` router; `.12` y `.228` móviles (MAC aleatoria; `.228` es un iPhone según NovaPlay); `.16` el Mac | ARP / NovaPlay | — |

**Para identificar el Hisense** (no se puede desde la red; sigue sin identificar): en la TV, *Ajustes → Soporte/Acerca de* anota el modelo y la versión de software; o abre en su navegador integrado `http://192.168.1.16:3140` (§4): su User-Agent dirá si es VIDAA/Android TV. Si el Chromecast está conectado por HDMI al Hisense, el Hisense en sí no participa en NovaPlay.

## 2. Descubrimiento de servicios

Comandos ejecutados (todos de lectura): `arp -an`, `dns-sd -B <tipo> local` para `_googlecast`, `_airplay`, `_raop`, `_androidtvremote2`, `_androidtvremote`, `_spotify-connect`, `_hap`, `_http`, `_workstation`, `_companion-link`, `_services._dns-sd._udp`, `dns-sd -L`, `dns-sd -G`.

Tipos de servicio anunciados en la LAN: `_airplay`, `_androidtvremote2`, `_asquic`, `_companion-link`, `_googlecast`, `_googlezone`, `_raop`, `_spotify-connect`.

| Protocolo | Resultado | Estado |
|---|---|---|
| Bonjour / mDNS / DNS-SD | El Chromecast anuncia `_googlecast._tcp` (puerto 8009), `_androidtvremote2._tcp` (puerto 6466), `_spotify-connect`, `_googlezone`, `_asquic` | SUPPORTED |
| Google Cast | Anunciado por mDNS; puertos 8008 / 8009 / 8443 **abiertos**; `eureka_info`: `name=Televisor de ejemplo`, `version=10`, `multizone_supported=true`. Sesión CASTv2 sin ejercitar (no se envió ningún mensaje) | PARTIAL |
| Android TV Remote v2 (control físico) | 6466 (control) y 6467 (emparejamiento) **abiertos**. Requiere código en pantalla; no se intentó | PARTIAL (alcanzable; sin emparejar) |
| AirPlay | Solo anuncia el propio Mac; el Chromecast no anuncia `_airplay` y el puerto 7000 está cerrado | UNSUPPORTED (Chromecast) · UNVERIFIED (Hisense) |
| DIAL (SSDP, puerto 8008) | `GET /ssdp/device-desc.xml` → 200, `deviceType urn:dial-multiscreen-org:device:dial:1`, `Application-URL …:8008/apps/`; SSDP unicast (`ST: …dial:1`) responde. No se lanzó ninguna app | SUPPORTED |
| SSDP / UPnP | SSDP unicast a `.13:1900` con `ssdp:all` → solo la descripción DIAL | SUPPORTED (SSDP) |
| DLNA MediaRenderer | ningún `MediaRenderer` en las respuestas SSDP | UNSUPPORTED |
| Android Debug Bridge (ADB) | puerto 5555 cerrado; `adb` no instalado en el Mac; sin Android SDK ni Java | UNSUPPORTED (desactivado por defecto; ver §13) |
| HDMI-CEC | no consultable por red sin ADB/Remote v2 | UNVERIFIED |
| API local del fabricante Hisense | No hay equipo Hisense localizado | UNVERIFIED |
| Wake-on-LAN | Requiere localizar el Hisense (MAC de su interfaz cableada/Wi-Fi) y que tenga la función activa | UNVERIFIED |
| `/setup/eureka_info` (8008) | responde; `build_info` y `detail` vienen vacíos (firmware reciente restringe el detalle sin autenticación) | PARTIAL |

Nota: `ca=464901` y `st=1` son campos del anuncio de Cast; su significado fino no se verificó, por eso no se interpretan.

## 3. Compatibilidad con NovaPlay Connect

Evidencia directa del uso real (base de datos de NovaPlay, cliente `192.168.1.13`): **207 reproducciones, 38,4 h, 14,1 GB, 0 errores, 19 eventos de buffering**; finales: 62 terminados, 84 «salió del reproductor», 53 detenidos, 7 timeout, 1 apagado del servidor. Es decir, la reproducción HTML5 de NovaPlay **funciona de forma estable** en ese cliente.

| Capacidad | Estado | Fundamento |
|---|---|---|
| Reproducción HTML5 (MP4 directo) | SUPPORTED | 207 reproducciones sin errores |
| HTTP Range | PARTIAL | Reproducción directa de MP4 y saltos funcionan; no hay prueba explícita por cliente (la mide la página de diagnóstico) |
| Fetch API, Cookies/localStorage, SVG, EventSource, SSE | UNVERIFIED (esperado SUPPORTED) | WebView Chromium 159 (UA) y build del frontend `chrome80`; **confirmado solo en Chrome del Mac** con la misma página. Falta en el equipo real |
| Reconexión automática de EventSource | UNVERIFIED | Mismo caso; la página lo mide (el servidor corta tras 5 eventos y cuenta reaperturas) |
| Media Source Extensions | UNVERIFIED | ídem |
| Pantalla completa | UNVERIFIED | requiere gesto del usuario con el mando; hay botón en la página |
| Navegación con mando | PARTIAL | Hay 207 reproducciones iniciadas por mando, pero faltan los códigos de tecla reales (la página los captura) |
| Selección de audio / subtítulos | UNVERIFIED | no se registra en la BD por cliente |
| Reproducción iniciada por comandos remotos (Connect) | UNVERIFIED | `paired_devices` está vacía en producción: nunca se ha vinculado un dispositivo. Plan real vs. simulado en §12 |
| Códecs: HEVC/AC-3/DTS | UNVERIFIED | la matriz real la mide la página (canPlayType + MediaCapabilities + clips reproducidos) |

Arquitectura elegida (CONNECT.md): **SSE + POST, LiveHub, `qrcode-generator`, ProfileService, Session Manager.** Veredicto con la información actual: **no requiere adaptaciones específicas** para un WebView Chromium 159. Excepciones a vigilar: (1) autoplay con sonido sin gesto (documentado en CONNECT.md; la página lo mide); (2) el QR solo es útil si la TV abre NovaPlay con la IP de la LAN (no `localhost`); (3) si en el futuro el cliente es el navegador del Hisense (VIDAA/Chromium antiguo), re-validar SSE y `chrome80`.

### Corrección aplicada (autorizada) — vigente tras el próximo reinicio del servidor
`backend/src/sessions/userAgent.ts` detecta TV con `Android.*\bTV\b|VIDAA|Hisense|CrKey|…`, pero el UA del Chromecast HD es `Android 14; Chromecast HD Build/…` y no coincide con ninguna → la BD lo guarda como `device_type = mobile`. Se añadió `Chromecast|Google TV` a la expresión: ahora Sesiones lo mostrará como **TV**. El servidor en marcha (no reiniciado) conserva el comportamiento anterior y las filas ya guardadas dicen `mobile`.

## 4. Diagnóstico desde el propio televisor (POC listo)

- Servidor temporal: `scripts/tv-diag-server.mjs` (otro puerto, **no es NovaPlay**, sin acceso a biblioteca/perfiles/credenciales, se apaga solo a los 180 min). Página: `docs/control-center/tv-diag/diag.html`; clips de prueba de 2 s en `docs/control-center/tv-diag/media/` (H.264+AAC, H.264 fragmentado, HEVC, VP9, AV1, H.264+AC-3 en MKV).
- **Está en marcha ahora:** abre `http://192.168.1.16:3140` en el navegador/app del televisor. Si la IP del Mac cambió: `node scripts/tv-diag-server.mjs` imprime la actual.
- Mide: User-Agent y Client Hints, resolución/viewport/DPR, núcleos y memoria, APIs web, 17 formatos (`canPlayType` + MSE), `MediaCapabilities`, **reproducción real** de los 6 clips con comprobación de vídeo decodificado y de audio, autoplay con sonido sin gesto, MSE real, latencia fetch/POST (15 muestras), HTTP Range (206), SSE + reconexión, FPS de `requestAnimationFrame`, si resuelve nombres `.local`, pantalla completa (botón) y **códigos de las teclas del mando** (botón de 15 s).
- Guarda el informe en `data/tv-diag/report-<fecha>.json` (sin datos personales; la IP remota del cliente). Se puede relanzar con «Repetir pruebas».
- **Validación del POC:** ejecutado en Chrome real del Mac como línea base (no es el TV): 6 clips, SSE 10 eventos con reconexión, Range 206, MSE OK. La página distingue correctamente lo que ese Chrome no hace (HEVC sin vídeo; MKV+AC-3 con vídeo pero **sin audio**), tras corregir un falso positivo que dábamos por bueno al principio.

## 5. Control remoto físico

| Acción | Vía posible | Estado |
|---|---|---|
| Consultar estado | Android TV Remote v2 (6466) o Cast `eureka_info` | UNVERIFIED |
| Apps instaladas | Android TV Remote v2 (con emparejamiento) | UNVERIFIED |
| Volumen / silencio | Android TV Remote v2 (teclas) o Cast; el Chromecast con Google TV puede controlar el volumen del TV por HDMI-CEC | UNVERIFIED |
| Cambiar HDMI | no es una función del Chromecast; dependería del Hisense (API del fabricante o HDMI-CEC) | UNVERIFIED |
| Abrir app / abrir URL | Android TV Remote v2 admite abrir un *app link*/URL; requiere emparejar | UNVERIFIED |
| Encender / apagar | Android TV Remote v2 (tecla power) / HDMI-CEC / WoL (solo Hisense) | UNVERIFIED |

No se ejecutó ningún comando que cambie el estado. **Procedimiento previo a cualquier prueba** (requiere tu presencia): (1) permiso «Red local» (ya concedido); (2) el emparejamiento Android TV Remote v2 muestra un **código de 6 caracteres en el televisor** que debes teclear; no se intenta evadir ese paso; (3) solo entonces probar *lecturas* (estado, apps) y, con tu OK expreso, una acción reversible (silencio y des-silencio).

## 6. Acceso directo a NovaPlay sin escribir la IP

| Opción | Estado | Comentario |
|---|---|---|
| Reservar IP fija al Mac (reserva DHCP en el router) | **PARTIAL → recomendada, el cambio es tuyo** | Resuelve la causa: la IP del Mac cambió `.16` → `.225` → `.230` → `.225` → `.16` en 7 días (registros «Red local: … usar en el Smart TV»). Con IP fija, el marcador/acceso directo no se rompe |
| Marcador / página de inicio en la app del Chromecast | UNVERIFIED | depende de qué app WebView usas (no identificada: el UA solo dice `wv`) |
| Nombre `.local` en vez de IP | UNVERIFIED | la página lo mide en el equipo real; en Android el DNS del WebView suele **no** resolver `.local`, por eso la prueba |
| PWA / registrar NovaPlay como app web | UNVERIFIED | Google TV no instala PWAs desde un navegador de forma estándar; depende de la app |
| APK propia (WebView con URL inicial + descubrimiento mDNS) | SUPPORTED por plataforma (Google TV admite APK) · **no implementada** | requeriría Android SDK y habilitar instalación de apps desconocidas/ADB en el TV (no se habilita automáticamente) |
| Abrir NovaPlay vía API oficial (Android TV Remote v2) | PARTIAL | tras emparejar, abre un URL; sin emparejar no |
| Google Cast | PARTIAL | el Chromecast lo anuncia; **NovaPlay Connect no es Cast** (decisión documentada). Un emisor Cast web carga el SDK desde servidores de Google (viola «sin Internet/CDN»). Una alternativa 100 % local sería un emisor CASTv2 en el servidor (requiere dependencia) |
| Chromecast como alternativa | **Ya es tu configuración real** | |

## 7. Arquitectura recomendada: NovaPlay TV Bridge (no implementar aún)

Módulo opcional del servidor con **adaptadores** detrás de una interfaz común (`discover()`, `state()`, `launch(url)`, `power()`, `volume()`), activado por dispositivo emparejado en Connect:

1. `generic-browser` — ya existe (NovaPlay Connect: SSE + POST). Sin cambios.
2. `androidtv-remote-v2` — **el adaptador con más valor para tu hardware real** (Chromecast HD/Google TV): descubrimiento `_androidtvremote2`, emparejamiento con código en pantalla, abrir URL, volumen, encender/apagar. Dependencia: implementar el protocolo (TLS + protobuf) o una librería pequeña; evaluar y pedir autorización antes.
3. `cast` — solo si hace falta reproducir sin la app WebView; descartado como primer paso.
4. `vidaa` / `hisense` — **no hay base para diseñarlo** hasta identificar el modelo y probar su API local con emparejamiento.

Orden sugerido: (a) reserva DHCP; (b) correr la página de diagnóstico en el equipo real; (c) añadir `Chromecast` a `userAgent.ts` (1 línea); (d) decidir si merece la pena emparejar Android TV Remote para abrir NovaPlay con un botón.

## 8. Pendiente que solo puedes hacer tú (necesita mando o pantalla)
1. En el televisor, abrir `http://192.168.1.16:3140` **con la misma app con la que abres NovaPlay** (el servidor de diagnóstico sigue activo, 180 min): registra `X-Requested-With` (paquete de la app) y todo el informe de §4.
2. Pulsar «Probar pantalla completa» y «Probar botones del mando».
3. Seguir el plan de validación real de §12.
4. Ajustes de Google TV → Sistema → HDMI-CEC (solo mirar si está activado).

## 11. Dirección estable del servidor (sin tocar el router)

Causa raíz medida: el Mac está en Wi-Fi con DHCP (`192.168.1.16` hoy) y su IP cambió cuatro veces en 7 días. Importa más de lo que parece: **el origen del WebView es `http://IP:3000`; `localStorage` y cookies (token de perfil, token de dispositivo de Connect) están ligados al origen**, así que cada cambio de IP hace que el Chromecast «olvide» perfil y vinculación. Una dirección estable no es comodidad: protege las sesiones autorizadas.

| Alternativa | Estado | Evaluación |
|---|---|---|
| **Reserva DHCP** (router `192.168.1.1`) | PARTIAL · recomendada · **cambio tuyo** | Fija IP al Mac y conserva el origen. Reservar por la MAC del **Wi-Fi** del Mac; si macOS tiene activada «Dirección Wi-Fi privada», la MAC puede rotar y la reserva fallaría: desactívala para esa red (Ajustes → Wi-Fi → Detalles). No se tocó la configuración del router |
| `<nombre-del-mac>.local` (Bonjour, ya existe: `LocalHostName` definido) | UNVERIFIED | Se resuelve entre Apple/Linux; el DNS de Android/WebView suele **no** resolver `.local`. La página de diagnóstico lo mide en el Chromecast (`resuelveNombreLocal`) |
| `novaplay.local` (alias propio) | UNVERIFIED | macOS solo anuncia su `LocalHostName`; un alias exige publicarlo: `dns-sd -P NovaPlay _http._tcp local 3000 novaplay.local <IP>` (sin dependencias; vive mientras corra el proceso). Mismo problema de resolución en Android. No publicado |
| Descubrimiento automático (`_novaplay._tcp` por mDNS) | DISEÑO | El servidor puede anunciarse lanzando `dns-sd -R` como proceso hijo (sin dependencias) y la APK lo descubre con `NsdManager`; sirve aunque cambie la IP. Requiere tocar el servidor: pendiente de autorización |
| Configuración persistente en el cliente | DISEÑO | La APK guarda el último servidor (SharedPreferences) y, si falla, redescubre por mDNS y luego, como último recurso, sondea `/api/health` en la /24. Ver `TV-APK-POC.md` |
| Estabilizar el origen en el cliente | DISEÑO | La APK puede cargar siempre un origen virtual fijo (p. ej. `http://novaplay.app`) y resolverlo internamente a la IP vigente; así `localStorage` sobrevive a cambios de IP. Coste: interceptar peticiones del WebView (incluido `/api/stream` con Range), con riesgo de rendimiento: evaluar solo si la reserva DHCP no es viable |

Recomendación en orden: **reserva DHCP → medir `.local` → mDNS `_novaplay._tcp` + APK**.

## 12. Plan de validación de NovaPlay Connect en el Chromecast físico

**Actualización 2026-12-16: la persona confirmó físicamente (iPhone + Chromecast «Televisor de ejemplo») el emparejamiento por QR y el envío de contenido; el vídeo sale por el televisor y no por el teléfono (filas 2 y 5 abajo, parcialmente).** Lo demás sigue sin registrar en hardware.

Antes de esa prueba **todas** las pruebas de Connect eran **simuladas** (Chrome real en servidor aislado: contexto 1920×1080 «TV» + contexto iPhone; ver `CONNECT.md`) y `paired_devices` en producción tiene 0 filas. Nada se ha ejecutado en el Chromecast. Cada fila marca el tipo de prueba:

| # | Prueba | Dónde | Tipo hoy | Cómo validarla de verdad |
|---|---|---|---|---|
| 1 | SSE + POST, reconexión | TV | SIMULADA (Chrome Mac) | Página de diagnóstico en el Chromecast: `sse`, `sseReconnect`, `postRtt` |
| 2 | QR + código | TV → móvil | **REAL (confirmado 2026-12-16)** | En el TV: «Vincular dispositivo»; escanear con el iPhone |
| 3 | Emparejamiento y autorización de perfil (PIN) | móvil | REAL en conjunto con la fila 2 (el emparejamiento funcionó); PIN no registrado aparte | Aprobar en el iPhone con un perfil con PIN; confirmar «conectado» en el TV |
| 4 | Reconexión | TV | SIMULADA | Con el TV vinculado, reiniciar el servidor **en entorno de pruebas** (no el de producción) o apagar/encender Wi-Fi del móvil; el TV debe volver sin repetir el QR |
| 5 | Reproducción remota | móvil → TV | **REAL (confirmado 2026-12-16: el vídeo sale por el TV)** | Desde el iPhone «Enviar al televisor» una película y un episodio |
| 6 | Eventos del mando | TV | SIN PROBAR | Botón «Probar botones del mando»: ←→↑↓, OK, Atrás, Play/Pausa, ⏪ ⏩ |
| 7 | Pantalla completa | TV | SIN PROBAR | Botón de la página y `F`/botón del reproductor |
| 8 | Audio y subtítulos | TV | SIN PROBAR | Un MKV con varias pistas: cambiar audio, activar subtítulos |
| 9 | Sincronización de progreso | TV ↔ móvil | PARCIAL (207 reproducciones guardan progreso en la BD; sin prueba cruzada) | Ver 5 min en el TV, abrir «Continuar viendo» en el iPhone |
| 10 | Autoplay con sonido sin gesto | TV | SIN PROBAR | `autoplaySinGestoConSonido` de la página (relevante para «enviar al TV») |

Regla: no se marca PASS ninguna fila SIN PROBAR/SIMULADA como validada en hardware; el informe final distinguirá «real» de «simulada». Las pruebas no deben interrumpir lo que se esté viendo ni usar el servidor de producción para pares de prueba (usar copia con `DATA_DIR` en otro puerto).

## 13. ADB por red (investigación; nada ejecutado)

Estado: **desactivado** (puerto 5555 cerrado) y sin herramientas locales (`adb`, Java, Android SDK ausentes).

**Requisitos**
- Mac: `adb` de *Android platform-tools* (descarga oficial o `brew install --cask android-platform-tools`; ~15 MB). Para compilar una APK además: JDK 17 y Android SDK (cmdline-tools + platform 34/35) o Android Studio (varios GB). Nada de esto se instaló.
- Chromecast: activar **Opciones de desarrollador** a mano: *Ajustes → Sistema → Acerca de → «Build de Android TV OS»* ×7 pulsaciones; luego *Sistema → Opciones de desarrollador → Depuración inalámbrica* (Android 11+). Lo debes hacer tú con el mando; no se habilita automáticamente.

**Emparejamiento autorizado (Android 11+)**: en el TV, *Depuración inalámbrica → Vincular dispositivo con código* muestra `IP:puerto` y un código de 6 dígitos; en el Mac: `adb pair 192.168.1.13:<puerto-de-vinculación>` e introducir el código; después `adb connect 192.168.1.13:<puerto-de-depuración>`. La clave del Mac queda en `~/.android/adbkey` y el TV pide aprobar «Permitir siempre desde este ordenador». No se evade ese paso.

**Comandos de diagnóstico (solo lectura, tras tu autorización)**
```
adb devices -l
adb shell getprop ro.product.model ; adb shell getprop ro.build.version.release
adb shell dumpsys activity activities | grep mResumedActivity     # app en primer plano (la que abre NovaPlay)
adb shell pm list packages -3                                      # apps de terceros instaladas
adb shell settings get global hdmi_control_enabled                 # HDMI-CEC activado (lectura)
adb shell dumpsys hdmi_control | head -40                          # estado CEC
adb shell dumpsys media_session | grep -E "package=|state="        # reproducción en curso (sin tocarla)
```
**Instalar una APK propia (con tu OK)**: `adb install -r novaplay-tv-debug.apk`. **Desinstalar**: `adb uninstall <paquete>`. No requiere Google Play; la APK de desarrollo se firma con clave de depuración local.
**Al terminar**: desactivar *Depuración inalámbrica* y, si quieres, las *Opciones de desarrollador*; en el Mac `adb disconnect && adb kill-server`. Mientras esté activa, **cualquier equipo con la clave autorizada de tu LAN puede controlar el dispositivo**: por eso no se deja encendida.

Descartado: root, bootloader, firmware, evadir la aprobación en pantalla.

## 14. Matriz de capacidades y arquitectura recomendada

| Capacidad | Estado | Nota |
|---|---|---|
| Identificar el dispositivo (modelo, nombre, IP, SO) | SUPPORTED | Chromecast HD · «Televisor de ejemplo» · `.13` · Android 14 |
| Reproducción HTML5 de NovaPlay | SUPPORTED | 207 reproducciones, 0 errores |
| mDNS / DNS-SD | SUPPORTED | |
| DIAL / SSDP | SUPPORTED | sin lanzar apps |
| Google Cast (puertos y `eureka_info`) | PARTIAL | sesión sin ejercitar |
| Android TV Remote v2 | PARTIAL | alcanzable, sin emparejar |
| ADB | UNSUPPORTED hoy (desactivado) | procedimiento en §13 |
| DLNA, AirPlay | UNSUPPORTED | |
| HDMI-CEC | UNVERIFIED | |
| Control de volumen/apagado/abrir URL | UNVERIFIED | exige emparejamiento |
| Identificar la app que abre NovaPlay | UNVERIFIED | `X-Requested-With` o `adb dumpsys` |
| Connect (QR, pairing, remoto) en hardware real | UNVERIFIED | solo simulado (§12) |
| SSE/EventSource/MSE/fullscreen en el equipo real | UNVERIFIED | página de diagnóstico lista |
| APK propia | DISEÑO | `TV-APK-POC.md` |
| Televisor Hisense | UNVERIFIED | no localizado |

**Arquitectura recomendada — NovaPlay TV** (capas, sin segundo backend):
1. **Servidor NovaPlay (sin cambios de arquitectura):** Connect (SSE + POST) tal cual; opcional, con autorización: anuncio mDNS `_novaplay._tcp` y `Chromecast` ya reconocido como TV.
2. **Cliente TV = APK WebView (alternativa A):** lanzador Leanback, abre NovaPlay a pantalla completa, recuerda/redescubre el servidor, no cambia el frontend. Media3 (alternativa B) solo si se midiera una carencia real del WebView.
3. **TV Bridge (opcional, después):** adaptador `androidtv-remote-v2` para encender/volumen/abrir NovaPlay, **solo con emparejamiento tuyo**; Cast descartado como primer paso (el SDK de emisor web viene de servidores de Google).
Orden: reserva DHCP → ejecutar diagnóstico en el TV → validar Connect real (§12) → decidir APK.

## 15. Evidencia

- Base de datos de NovaPlay (solo lectura): tabla `devices` → `192.168.1.13`, dos `device_id` con UA Chromecast HD (Chrome 158 → 159); `playbacks` unidos por dispositivo → 207 / 38,4 h / 14,1 GB / 0 errores / 19 buffers; `paired_devices` → 0 filas. Registros del servidor: líneas «Red local: http://192.168.100.{16,225,230}:3000 ← usar en el Smart TV».
- mDNS: `_googlecast._tcp` → `Chromecast-HD-<id>` en `<id-dispositivo>….local:8009`, TXT `md=Chromecast HD`, `fn=Televisor de ejemplo`, `ve=05`, `ca=464901`, `st=1`; `_androidtvremote2._tcp` → «Televisor de ejemplo» en `Android_<id>.local:6466`; ambos hosts → `192.168.1.13`.
- Bloqueo de red local: `nc`/`curl`/`ping` a `.12/.13/.228` → `No route to host` instantáneo; al router (`.1`) → conexión correcta. Se probó también fuera del sandbox de la herramienta: mismo resultado, lo que apunta al permiso «Red local» de macOS (o aislamiento de clientes de Wi-Fi) y no a un fallo del dispositivo.
- Código: `backend/src/sessions/userAgent.ts` (expresión de TV), `frontend/vite.config.ts` (`target: es2019, chrome80, safari13`), `frontend/src/lib/connectClient.ts` (EventSource con ticket), `docs/control-center/CONNECT.md`.
- POC: `scripts/tv-diag-server.mjs`, `docs/control-center/tv-diag/`.
- Segunda ronda (con «Red local»): `nc -z` a 5555/7000/8008/8009/8443/6466/6467/9000; `curl …:8008/setup/eureka_info?params=name,version,build_info,device_info,detail,opt_in`; `curl …:8008/ssdp/device-desc.xml`; SSDP unicast a `.13:1900` (DIAL y `ssdp:all`); `which adb`/Java. Se omitieron del informe MAC, identificadores y claves.
- Corrección: `backend/src/sessions/userAgent.ts` (+`Chromecast|Google TV`) y `backend/test/useragent.test.ts` (3 pruebas: Chromecast HD/variantes TV, y que móviles/tablets Android, iPhone, Mac y Tizen no cambian).

## 16. Restricciones respetadas
No se apagó ni se cambió nada en el televisor (volumen, canal, HDMI, firmware); no se interrumpieron reproducciones; no se intentó obtener credenciales ni evadir PIN/emparejamiento; no se habilitaron opciones de desarrollador ni se instaló nada en el TV; sin servicios cloud ni dependencias nuevas; **NovaPlay (puerto 3000) no se tocó ni se reinició**; no se modificó código de NovaPlay Connect. Único proceso nuevo: el servidor de diagnóstico del puerto 3140 (apagado automático).
