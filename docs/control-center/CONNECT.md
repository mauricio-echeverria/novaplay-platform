# NovaPlay Connect: vinculación por QR y control remoto

Todo local: mismo servidor, misma base SQLite (migración #3, tabla `paired_devices`), **sin servicios externos**. Única dependencia nueva: `qrcode-generator` (frontend, sin dependencias, genera el QR en el navegador del televisor).

## Decisiones
- **Transporte: SSE + POST**, no WebSocket. Reutiliza el patrón de `LiveHub` y Express, funciona en Safari iOS y navegadores de Smart TV, y evita añadir `ws` (Node no trae servidor WebSocket). Servidor→cliente: SSE; cliente→servidor: POST. Heartbeat 15 s, reconexión 1→15 s, vigilante de silencio de 40 s, una conexión por dispositivo. El vídeo nunca pasa por aquí: sigue `/api/stream` y el motor de reproducción.
- El celular controla un **cliente NovaPlay abierto y vinculado**. No es Google Cast.

## Flujo de vinculación (`backend/src/connect/ConnectService.ts`)
1. TV: `POST /api/connect/pair/start` → `{id, pollSecret, token, code, expiresAt}` (5 min).
2. QR = `http://<host>/connect?t=<token>` + código de 6 dígitos (`crypto.randomInt`). El QR **no** contiene PIN, tokens de perfil ni credenciales permanentes.
3. Celular: `POST /pair/lookup` (por token o código) → estado «autorizando», nombre estimado del solicitante.
4. Celular: `POST /pair/:id/approve` con `X-NovaPlay-Profile` (sesión del perfil; si tiene PIN ya lo pasó al elegirlo) y `confirm:true`. Solo entonces se crea el dispositivo.
5. TV: sondea `GET /pair/:id/status` con `X-NovaPlay-Poll` (solo ella conoce el secreto) y recibe **una única vez** `{deviceToken, profileToken}`; un segundo sondeo no los devuelve (anti-replay).
6. El token y el código se invalidan al completar, rechazar, cancelar o expirar. Solo se guarda el SHA-256 de los tokens.

Estados: esperando · autorizando · conectado · expirado · rechazado · cancelado.

## Seguridad
- **Autorización por dispositivo y por perfil**: un dispositivo pertenece a un perfil; solo ese perfil (sesión válida) lo ve, renombra, controla o desvincula. Un perfil nunca controla dispositivos de otro.
- **Rate limiting**: 5 búsquedas fallidas por IP → bloqueo 5 min (429, también con un código válido); 40 fallos globales/5 min; 10 inicios/min por IP; 20 vinculaciones pendientes máximo; 300 peticiones/min por IP y 120 comandos/min por perfil; 8 dispositivos por perfil.
- **Origin/CSRF**: sin cookies; toda petición con efectos exige cabecera personalizada (`X-NovaPlay-Profile/-Device/-Poll`) y se valida `Origin` contra `Host` (403 `BAD_ORIGIN`). No se concede CORS.
- **Tickets SSE**: `EventSource` no admite cabeceras, así que el SSE se abre con un ticket de 30 s y un solo uso (`POST /ticket`); el token permanente nunca va en la URL. El token de QR se quita de la URL/historial del celular al leerlo.
- **Comandos**: lista blanca y rangos (`connect/validate.ts`); `cmdId` único (duplicado → mismo resultado, sin reenviar); `seq` creciente por dispositivo y caducidad de 15 s (el televisor descarta lo vencido o fuera de orden); confirmación (`ack`) real del televisor o `timeout`/`offline`/`unsupported`/`busy`. El estado que informa el televisor se sanea antes de reenviarlo.
- **Revocación inmediata**: desvincular (o cambiar PIN / archivar el perfil) revoca token de dispositivo y sesión de perfil, cierra el SSE (evento `revoked`) y limpia las credenciales del televisor.
- **Auditoría** en la tabla `audit` (acciones `connect.*`: inicio, aprobación, rechazo, cancelación, bloqueos, comandos, desvinculación). Visible en el Control Center junto a las sesiones.
- No se reproduce nada ajeno sin confirmar: `open` con reproducción activa devuelve `busy` y el celular pide confirmación (`replace:true`).

## Limitaciones (documentadas, no ocultas)
- **HTTP local no está cifrado**: quien vea la red Wi-Fi puede leer tokens y comandos. Úsalo solo en una red doméstica de confianza. No expongas NovaPlay a Internet (el guard de red local sigue activo).
- Un perfil sin PIN puede ser elegido y aprobar vinculaciones desde cualquier dispositivo de la LAN: **pon PIN a los perfiles** que no quieras compartir.
- Las solicitudes de vinculación viven en memoria: reiniciar el servidor las cancela (los dispositivos ya vinculados persisten).
- El televisor debe abrir NovaPlay con la dirección de red local (no `localhost`) para que el celular alcance el QR (la pantalla lo avisa).
- Los navegadores pueden bloquear el autoplay con sonido al abrir contenido remoto si nadie interactuó antes con la página del televisor.
- **HTTPS local (evaluado, no implementado)**: una CA local o un certificado autofirmado exigen instalar/confiar el certificado en cada celular y televisor (los Smart TV rara vez lo permiten); por eso se deja como mejora opcional (p. ej. `mkcert` + `HTTPS_KEY/CERT`). El diseño ya es compatible: el QR usa `window.location.origin`.
- Saltar intro/créditos: NovaPlay no almacena segmentos de intro/créditos, así que el reproductor no anuncia esa capacidad y el celular no muestra esos botones (no se simulan). El volumen es el **del reproductor**, no el físico del televisor.

## Rutas
Públicas LAN: `POST /api/connect/pair/{start,lookup}`, `GET|POST /pair/:id/{status,cancel,reject}` (el estado y la cancelación exigen el secreto del TV).
Perfil (celular): `POST /pair/:id/approve`, `POST /ticket`, `GET /events?ticket=`, `GET /devices`, `PATCH|DELETE /devices/:id`, `POST /devices/:id/command`.
Dispositivo (TV): `POST /ticket`, `GET /events?as=device&ticket=`, `POST /device/{state,ack}`.
Administrador: `GET /api/admin/connect`, `POST /api/admin/connect/devices/:id/revoke` (CSRF, auditado).
UI: TV `/pair` (también desde «Vincular dispositivo» en «¿Quién está viendo?»), celular `/connect` y `/remote`, «Mis dispositivos» en `/profile`, botón «Otro dispositivo» en detalle de película/serie, buscador y «Continuar viendo»; Control Center → Sesiones → «Dispositivos vinculados».

## Validación (2026-12-16, servidor aislado, Chrome real: contexto TV 1920×1080 + contexto iPhone 390×844)
TV muestra QR (decodificado con un lector independiente) y código → celular lo introduce → confirma → el TV queda vinculado y arranca su sesión de perfil → `/remote` ve el TV conectado → enviar película desde el detalle (TV navega al reproductor) → Pausar / +10 s / Reproducir confirmados en el vídeo del TV → película sin botones anterior/siguiente → abrir una serie con reproducción activa exige confirmar el reemplazo → serie con «siguiente» operativo → «Desvincular» deja al TV sin credenciales al instante. Capturas en `docs/connect-screens/`. **No** probado: cámara real de un iPhone escaneando, Smart TV físico, cambio de audio/subtítulos remoto (cubierto por pruebas, no E2E), reconexión tras reinicio del servidor.

## Destino de reproducción (corrección 2026-12-16)
**Causa raíz del «se reproduce en el teléfono»**: el envío remoto solo existía en el botón secundario «Otro dispositivo»; los botones principales (Reproducir del Hero, detalle, filas de episodios, «Continuar viendo», buscador) eran enlaces a `/watch/…` que siempre abrían el reproductor local. No había un destino global.
**Corrección** (sin tocar el servicio de emparejamiento): `state/destination.ts` guarda el destino de la sesión (`sessionStorage`; por defecto «Este dispositivo»; solo cambia si la persona lo elige en el selector de la barra superior, icono de dispositivos). `PlayLink` sustituye a los enlaces `/watch/…` en Hero, detalle de serie/película, filas de episodios, Continuar viendo, buscador e historial: con destino remoto envía `open` al televisor y el teléfono se queda donde está. «Mi lista» e Inicio llegan al televisor por sus tarjetas → detalle → Reproducir. Si el televisor está ocupado pide confirmar el reemplazo; si está desconectado/no responde muestra el error y ofrece «Reproducir aquí» (nunca cae a local en silencio). Si el dispositivo se desvincula, el destino se limpia. El propio televisor vinculado siempre reproduce en local.

## Reproducción remota: confirmación real, autoplay y parada (2026-12-16, 2.ª corrección)
- **Confirmación real**: `open` ya no se da por bueno al entregarse. El televisor navega al reproductor existente y solo responde cuando el vídeo **arranca** (`ok`), falla (`error`) o el navegador bloquea el autoplay (`blocked`). El teléfono espera hasta 30 s (el motor puede estar preparando el formato) y solo entonces dice «Reproduciendo en …» y pasa a `/remote`. Si el contenido ya se está reproduciendo, confirma al instante.
- **Autoplay bloqueado**: el televisor muestra «Pulsa Reproducir para iniciar» con un botón enfocado y el teléfono avisa de que el navegador bloqueó el inicio automático (no dice «reproduciendo»).
- **Comando `stop`** (sale del reproductor a la ficha del contenido). Validación de contenido en servidor (existe y está disponible) antes de molestar al televisor.
- **Receptor global**: `RemoteAgent` escucha en cualquier pantalla (inicio, catálogos, detalle, reproductor, y también en carga o selección de perfil).
- **Dos errores corregidos**: (1) apagar el servidor enviaba `revoked` a los televisores y estos **borraban su vinculación** — ahora solo se revoca al desvincular; (2) al salir del reproductor se guardaba posición 0 (el `<video>` ya no existía) y se perdía el progreso — ahora se conserva la última posición.
- Sin cambios en mecanismos que no existían: seguimos sin WebSocket, sin Cast SDK, sin APK.

## Procedimiento de prueba física (iPhone + Chromecast «Televisor de ejemplo»)
Requisito: el servidor del Mac **reiniciado** con esta versión (`./start.sh`; no lo hagas con reproducciones activas) y el iPhone y el Chromecast en la misma Wi-Fi. La IP del Mac ha cambiado varias veces: usa la actual.
1. En el Chromecast abre NovaPlay con `http://<IP-del-Mac>:3000` (no `localhost`). En «¿Quién está viendo?» → **Vincular dispositivo** (si ya estaba vinculado con la versión anterior, funciona igual; si quieres limpiar, desvincúlalo en Perfil → Mis dispositivos).
2. En el iPhone: escanea el QR (o `/connect` + código), elige tu perfil (con su PIN si lo tiene), nombra el equipo «Televisor de ejemplo» y **Aprueba**.
3. En el iPhone toca el icono de dispositivos de la barra superior → **Televisor de ejemplo · Conectado**. Debe aparecer «Televisor de ejemplo» junto al icono.
4. Busca una serie/película, abre un episodio y pulsa **Reproducir**. ✔ El vídeo empieza **en el televisor**, el iPhone salta a **Remote** y **no** abre su reproductor.
5. Desde Remote: pausar, +10 s / −10 s, barra de progreso, siguiente/anterior (series), **Detener**. En una película no deben verse anterior/siguiente.
6. Casos: con algo ya reproduciéndose en el televisor, enviar otro contenido pide confirmar el reemplazo. Si el televisor muestra «Pulsa Reproducir para iniciar», el navegador bloqueó el autoplay: pulsa OK en el mando (anota que ocurrió). Apaga el Chromecast o cambia de Wi-Fi: el iPhone debe decir que no está conectado y **no** reproducir en el teléfono.
7. Para ver de dónde sale el vídeo: Control Center → Sesiones (la reproducción debe figurar en el dispositivo del Chromecast, con su IP `.13`, no en la del iPhone).
8. Anota: ¿arranca solo?, ¿hay botón «Pulsa Reproducir»?, ¿latencia entre pulsar y ver imagen?, ¿qué app/WebView abre NovaPlay? Esa información queda pendiente de tu confirmación.

## Estado de la prueba física
**Connect se consolida como FUNCIONAL (2026-12-16).** La persona probó con iPhone + Chromecast con Google TV «Televisor de ejemplo» y confirmó:

| Funcionalidad | Evidencia |
|---|---|
| Emparejamiento mediante QR (iPhone ↔ Chromecast) | **CONFIRMADO FÍSICAMENTE** |
| Envío de contenido desde el iPhone al televisor | **CONFIRMADO FÍSICAMENTE** |
| El vídeo se reproduce en el televisor y **no** en el teléfono | **CONFIRMADO FÍSICAMENTE** |
| Aprobación con perfil/PIN, destino de reproducción, comandos remotos (pausa, ±10 s, barra, siguiente/anterior, detener), reemplazo con confirmación, desconexión/revocación, reconexión SSE, persistencia de vinculaciones, recuperación de progreso | **Solo pruebas automatizadas y E2E simulado** (Chrome real en servidor aislado, TV 1920×1080 + iPhone emulado; 294 backend + 84 frontend). En el hardware real no se registraron esos detalles |
| Autoplay con sonido sin gesto, latencia, audio/subtítulos, pantalla completa, botones del mando, app que abre NovaPlay | **Sin registrar** (pendientes menores) |

Pendientes menores conservados: autoplay sin gesto en el WebView real, Mi lista sin botón directo, HTTPS local opcional, segmentos intro/créditos (sin datos), anotar latencia y comportamiento del mando. La IP del Mac sigue cambiando: se resuelve en la siguiente fase (APK + mDNS, ver `TV-APK-POC.md`).

**NovaPlay TV (APK):** el televisor puede usar la APK `android-tv/` (UA `NovaPlayTV/1.0.0` → «NovaPlay TV», tipo TV). Almacenamiento distinto del navegador anterior ⇒ primera vinculación nueva; revocar la antigua en Mis dispositivos. Ver `NOVAPLAY-TV.md` §11.
