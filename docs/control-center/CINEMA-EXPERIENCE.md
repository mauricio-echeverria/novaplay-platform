# NovaPlay — Cinema Experience (2026-12-19)

Estado por bloque, decisiones, límites reales y activación. Pruebas: backend 342 (con `--testTimeout=60000`, ver «Pruebas»), frontend 103, typecheck limpio.
**TV física NO validada** (solo Chrome 159 headless con UA de Google TV y servidor aislado).

## Auditoría previa (lo que ya existía y se reutilizó)
Reproductor con reintentos/recuperación de posición, tarjeta «A continuación» (últimos 40 s), preferencias de perfil (`audioLang`, `subtitleLang`, `subtitlesOn`, `autoplay`, `speed`, sincronizadas), `focusMemory` (restaurar foco al volver), navegación espacial con D-pad, Back correcto en la APK, `FLAG_KEEP_SCREEN_ON` solo durante reproducción, rotación del Hero con pausa. No se duplicó nada de esto.

## A — Hero
`lib/heroLogo.ts`: ancho del logo = `min(46vw TV · 34vw escritorio · 70vw móvil, altura máx. × relación de aspecto)` según las dimensiones reales de la imagen (conserva proporción). Velo `.tv .scrim-left` más firme; el lado del sujeto queda limpio. La rotación solo avanza con el hero visible (IntersectionObserver) y sigue pausada por teclado/hover. Límite: un logo muy ancho puede rozar a un personaje si el backdrop lo coloca a la izquierda (no hay detección de rostros).

## B — Smart Skip
- Detección por **huella de audio** (`backend/src/smartskip/fingerprint.ts`): mono 8 kHz, FFT 2048, 33 bandas, 32 bits/fotograma (0,064 s), búsqueda del tramo común más largo con tolerancia a desplazamientos y volumen. Compara cada episodio con hasta 3 vecinos de la temporada; exige acuerdo de ≥ 2 pares (o 1 par con confianza ×0,6 si solo hay otro episodio).
- Ventanas: intro = primeros 7 min; créditos = últimos 5 min. Intro 15–200 s, créditos 20–300 s. Episodios < 10 min o sin pareja: no se analizan (se anota el motivo).
- **Resumen («recap») no se detecta**: cambia en cada episodio; solo manual.
- Las detecciones nacen **pendientes**; el reproductor solo recibe intervalos **aprobados** (`GET /api/episodes/:id/segments`). Lo manual queda aprobado y no lo pisa un reprocesado.
- Análisis en segundo plano, `nice -n 15`, un episodio a la vez, **espera mientras haya reproducción activa**. No arranca solo: lo lanza el administrador (temporada, serie o «analizar lo pendiente»).
- SQLite (migración #5, solo añade): `media_segments`, `segment_analysis`, `cinema_stats`.
- Control Center `/admin/smart-skip`: series, episodios, confianza, aprobar/desactivar/editar/quitar, aplicar a la temporada, reprocesar, aprobar por umbral.
- Medición real (Accel World T1, 24 episodios, Mac con carga alta): **65 s en total**; 22 intros y ~20 créditos detectados, longitudes coherentes (≈ 89–99 s intro, ≈ 80 s créditos). Los bordes pueden variar ±10 s en algunos episodios → revisar antes de aprobar en bloque. Sin verificación auditiva humana: por eso nada se aprueba solo.

## C — Siguiente episodio
`UpNextCard` (miniatura, T·E y título reales, Reproducir ahora / Cancelar / Ver créditos), cuenta atrás configurable (3–30 s, perfil) que arranca al empezar los créditos aprobados; sin créditos definidos se mantiene el comportamiento previo (últimos 40 s, avance al terminar). Respeta `autoplay`; cruza temporadas (`nextEpisodeId`); avisa si falta un episodio en la numeración; guarda progreso al cambiar; **nunca en películas**.

## D — Modo Ambiente (por dispositivo)
`AmbientMode`: Off/3/5/10/15 min (`localStorage novaplay.ambient.minutes`; por defecto 10 en TV, apagado en el resto; ajuste en Perfil → Este dispositivo). Fondos + logo original + año/géneros, deriva lenta (solo `transform`/`opacity`), texto que cambia de esquina en cada diapositiva (anti-quemado). Cualquier tecla/toque lo cierra y esa pulsación no actúa. Nunca en `/watch`, `/pair`, `/connect`, `/remote`, con diálogos abiertos, vídeo reproduciéndose o pestaña oculta. Sin audio ni vídeo.

## E — Reproductor
Omitir intro/resumen/créditos (botón o Enter con el mando), salto automático por perfil, «Quedan mm:ss · Termina hh:mm» (según velocidad), selector rápido de episodios de la temporada, chip de calidad (720p/1080p/4K · adaptado), tarjeta de siguiente. Audio/subtítulos/velocidad por perfil ya existían. Compatibilidad Connect intacta.

## F — Android TV
Auditoría sin cambios nativos: Back y KEEP_SCREEN_ON correctos, WebView aceleradas; no se recompiló ni instaló la APK. Pendiente de prueba física: foco, rendimiento y Ambient en el Chromecast.

## G — Preferencias de perfil (sincronizadas)
Nuevas: `autoSkipIntro`, `autoSkipRecap`, `autoSkipCredits`, `nextCountdown`. Ya existían: autoplay, idioma audio/subtítulos, subtítulos, velocidad. Ambient: por dispositivo.

## H — Observabilidad (solo medidas reales)
En `/admin/smart-skip`: intros detectados, pendientes, aprobados/manuales, episodios analizados, tiempo de análisis (total/medio), saltos por tipo, siguiente automático y clics, activaciones de Ambient, reproducciones simultáneas, CPU/memoria, errores del reproductor (24 h). Contadores en `cinema_stats` (`POST /api/cinema/event`, lista cerrada).

## Archivos
Backend: `smartskip/{fingerprint,SegmentService}.ts`, `contracts/segments.ts`, `persistence/db.ts` (#5), `services.ts`, `routes/{api,admin}.ts`, `profiles/ProfileService.ts`, `contracts/profile.ts`. Frontend: `lib/{segments,ambientMode,heroLogo}.ts`, `components/{AmbientMode,Hero}.tsx`, `components/player/{VideoPlayer,useSmartSkip,UpNextCard,EpisodePicker}`, `pages/ProfilePage.tsx`, `admin/pages/SmartSkip.tsx`, `index.css`. Pruebas: `backend/test/{smartskip,cinema-api}.test.ts`, `frontend/test/{segments,ambientMode,heroLogo}.test.ts`.

## Pruebas
`npm run typecheck` limpio. Frontend 103/103. Backend 342/342 **con `--testTimeout=60000`**; con el límite por defecto (5 s) fallaron 15 pruebas con FFmpeg/sharp ya existentes por timeout al coincidir con carga alta de la máquina (load 14–39), no por lógica. Navegador real (Chrome 159, servidor aislado, media clonada): omitir intro (seek sin reiniciar), tarjeta con cuenta atrás, cancelar, avance automático al siguiente, Ambient (no activa a 9 min, sí a 11, cierra con Enter sin actuar, no en `/watch`). Capturas: 390×844, 768×1024, 1440×900, 1920×1080, 3840×2160 en `scratchpad/iso13/shots/{before,after}`.

## Activación en producción
1. `npm run build` y reiniciar el 3000 (lo hace el usuario; la migración #5 es automática; hacer copia de `data/homeflix.db` antes).
2. `/admin/smart-skip` → analizar series (con nadie reproduciendo), revisar y aprobar.
3. Perfil → activar omitir automático y cuenta atrás; Perfil → Este dispositivo → Modo Ambiente.

## Pendiente / límites
Validación en el Chromecast; recap solo manual; bordes ±10 s; sin detección de rostros para logos; sin escritura de intervalos desde NovaPlay Connect.
