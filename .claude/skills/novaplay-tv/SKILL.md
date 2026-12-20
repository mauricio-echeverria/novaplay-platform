---
name: novaplay-tv
description: App NovaPlay TV (APK Android TV/Google TV con WebView) — compilar, descubrimiento mDNS, configuración, WebView, integración Connect, instalación por ADB, diagnóstico y pruebas. Úsala cuando haya que tocar android-tv/, compilar o instalar la APK en el Chromecast o diagnosticar por qué la app no encuentra el servidor.
---

# NovaPlay TV (APK)
Documento maestro: `docs/control-center/NOVAPLAY-TV.md` (no lo dupliques; léelo). Proyecto: `android-tv/` (Kotlin, sin dependencias de runtime, `com.novaplay.tv`). Estado en `progress.json → novaplayTv`.

## Reglas que no se rompen
- La APK **reutiliza** frontend, reproductor, perfiles y Connect: no crear otro backend/reproductor/SQLite ni servicio de control remoto.
- Solo red local: `UrlPolicy` rechaza dominios/IPs públicas; `NavPolicy` restringe la WebView al origen autorizado; **nunca** ignorar errores SSL, ni `addJavascriptInterface`, ni guardar tokens/PIN (solo URL + nombre).
- Descubrimiento: `_novaplay._tcp` + validar `/api/health` (`app=novaplay`); el nombre anunciado no basta; sin escaneo de puertos/IPs; un servidor guardado nunca se cambia solo.
- Atrás es lo único que intercepta Android; D-pad/OK/multimedia los procesa `spatialNav`/`VideoPlayer` (no duplicar).
- **Nunca** instalar por ADB sin autorización expresa del usuario y con el Chromecast libre; `tv-install.sh` exige serial + `--yes`; no desinstalar ni tocar otras apps; no activar ADB por el usuario.
- Respetar la concurrencia entre sesiones (CLAUDE.md): respaldar `android-tv/` y `backend/src` antes de cambios grandes; un único responsable del build/activación; no reiniciar el puerto 3000.

## Flujo
1. `scripts/tv-build.sh` (unitarias + `assembleDebug` + verificación SHA-256/manifest). Entorno: `scripts/tv-env.sh` (JDK 17, SDK `/opt/homebrew/share/android-commandlinetools`).
2. Prueba sin televisor: emulador `novaplay_tv` (Google TV arm64, 1920×1080): `emulator -avd novaplay_tv -no-window -gpu swiftshader_indirect`, servidor **aislado** (`PORT=3152 DATA_DIR=<copia> MDNS=off`, el emulador lo ve en `10.0.2.2:3152`), `adb -s emulator-5554 …`, capturas con `exec-out screencap -p`. Apagar con `adb -s emulator-5554 emu kill` y matar solo el servidor que arrancaste.
3. Instalación real: seguir NOVAPLAY-TV.md §4 (`adb pair` ≠ `adb connect`; los puertos son distintos) y `scripts/tv-discover.sh` → `scripts/tv-install.sh <serial> --yes`. Logs: `scripts/tv-logs.sh`.
4. Diagnóstico: Ajustes → Diagnóstico de conexión; si no aparece el servidor: mismo segmento de red (mDNS no cruza routers), `MDNS=off`, configuración manual.

## Pruebas
Unitarias en `android-tv/app/src/test/` (lógica pura: URL, navegación, validador, backoff, almacenamiento). Backend: `useragent.test.ts` (NovaPlayTV→tv) y `api.test.ts` (health `app`). Frontend: `logic.test.ts` (`detectTv`). No declarar PASS físico sin la lista del §13 confirmada por la persona.

## Cambios que afectan a la APK
Si cambia `/api/health`, el esquema de mDNS (`backend/src/network/mdns.ts`) o el User-Agent, actualizar `ServerValidator`/`WebActivity` y mantener el modo compatible para servidores sin reiniciar. El origen del WebView está atado a la IP: documentar siempre el impacto (perfil y vinculación).

## Procedimiento ADB aprendido
Ver «Procedimiento ADB aprendido con el Chromecast» en AGENTS.md (descubrir puertos por mDNS, pair ≠ connect, instalar solo con `tv-install.sh --yes`, apagar la depuración solo si se pide).

## Cinema Experience en TV (2026-12-19)
Modo Ambiente (10 min por defecto en TV, ajuste por dispositivo), tarjeta de siguiente episodio y botón «Omitir» (Enter con el mando) viven en el frontend; la APK no cambió (Back y KEEP_SCREEN_ON ya correctos). Validación física en el Chromecast pendiente: foco, rendimiento 4K y Ambient. Ver `docs/control-center/CINEMA-EXPERIENCE.md`.
