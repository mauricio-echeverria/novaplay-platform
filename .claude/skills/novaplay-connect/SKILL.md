---
name: novaplay-connect
description: Vinculación por QR, destino de reproducción y control remoto de NovaPlay Connect (celular → televisor). Úsala al tocar backend/src/connect, routes/connect.ts, DeviceSelector/PlayLink, RemotePage, RemoteAgent o al diagnosticar «se reproduce en el teléfono / el televisor no responde».
---

# NovaPlay Connect

Diseño, seguridad y limitaciones: `docs/control-center/CONNECT.md`. Transporte **SSE + POST** (sin WebSocket, sin Google Cast, sin APK).

## Piezas
- Backend: `connect/ConnectService.ts` (emparejamiento, dispositivos `paired_devices`, SSE, comandos con ack), `connect/validate.ts` (lista blanca), `routes/connect.ts`, contrato `contracts/connect.ts`.
- Televisor (receptor): `RemoteAgent` global (también en carga y «¿Quién está viendo?») → `lib/connectClient.ts` (`startDeviceAgent`) → puente del reproductor en `VideoPlayer` (`registerPlayerBridge`). **Un solo reproductor**; no hay segundo.
- Teléfono: `state/destination.ts` + `DeviceSelector` (destino de la sesión, explícito) + `PlayLink` (todo enlace `/watch/…` pasa por él) + `RemotePage`.

## Reglas que no se rompen
- «Reproducir» con destino remoto **nunca** abre el reproductor local ni hace peticiones de vídeo en el teléfono; sin fallback silencioso: si el televisor no está disponible se informa y se ofrece «Reproducir aquí».
- `open` se confirma al teléfono **solo cuando el vídeo arranca** (`resolveOpen`); autoplay bloqueado → estado `blocked` + botón «Reproducir» en el televisor; nunca «Reproduciendo» sin confirmación.
- Reproducción activa → `busy` y confirmación de reemplazo.
- Comandos: `play pause seekBy seek stop next previous audio subtitle volume open`; solo lo que el reproductor anuncia (`caps`); películas sin anterior/siguiente.
- Apagar el servidor **no** revoca (`kick` sin `revoked`); solo desvincular/cambiar PIN/archivar revocan. Probar siempre un reinicio del servidor de pruebas.
- Salir del reproductor conserva la última posición (`lastKnown`) para no guardar progreso 0.
- Nunca imprimir tokens de dispositivo/ticket/QR. Pruebas siempre en servidor aislado (`DATA_DIR` + otro puerto); no reiniciar el del usuario.

## Validación
`npm run typecheck && npm test && npm run build`. E2E con dos contextos de Chrome (TV 1920×1080 + iPhone emulado): vincular, destino, buscar episodio, reproducir en el TV, pausa/±10/siguiente, película (sin prev/next), detener, reanudar, reinicio del servidor, desconexión, revocación, y comprobar que el teléfono no pide `/api/stream` ni `/api/playback` (solo el receptor, con Range). Autoplay bloqueado: simular rechazo de `play()`.

## Prueba física (iPhone + Chromecast)
**Confirmada por la persona (2026-12-16)**: QR, emparejamiento y envío de contenido funcionan; el vídeo se reproduce en el televisor, no en el teléfono. Procedimiento en `docs/control-center/CONNECT.md`.
- Distingue siempre **confirmado físicamente** (QR, emparejamiento, envío, reproducción en el TV) de **validado solo por pruebas/simulación** (comandos remotos, reconexión, revocación, persistencia, progreso) y **sin registrar** (autoplay sin gesto, latencia, audio/subtítulos, mando).
- Siguiente fase: NovaPlay TV APK (WebView) con descubrimiento `_novaplay._tcp` por mDNS (el servidor ya lo anuncia; `docs/control-center/TV-APK-POC.md`). No declares nuevos éxitos físicos sin confirmación de la persona.
