# Fase 6 — Cierre (Discovery & Artwork Edition)

Estado: **A PASS · B PASS · C PASS · D PASS · E PARTIAL (falta el Hisense físico) · F PARTIAL (3 criterios pendientes, ver abajo)**.
Pruebas: backend 233 + frontend 62 = **295** (antes 261). `typecheck`, `test` y `build` limpios.

## Qué se hizo
- **E**: diálogo de PIN con teclado numérico (`usePinDialog`/`PinPad`; sin `window.prompt`; foco atrapado en modales; Atrás/Escape cierran y devuelven el foco; crear/cambiar con confirmación; PIN actual para cambiar/archivar; bloqueo temporal visible). Anillo de foco más fino en escritorio y grueso en TV (`html.tv`). Resultados de búsqueda sin desbordes en 390 px.
- **C**: `contentType` explícito en `metadata.json` (67 series clasificadas con evidencia; el idioma ya no decide); filtro por resolución real (FFprobe: 480p o menos/720p/1080p/1440p/4K/desconocida; una serie mixta aparece en cada resolución que tenga); buscador de episodios ampliado (`S01E07`, `1x07`, «hunter 7», «solo leveling temporada 2», con respaldo por título) y botón «Ver serie»; filas dinámicas del Inicio (en progreso, recomendadas, pendientes, tipo, acción, fantasía, terror/sobrenatural, romance, comedia) sin filas < 4 series ni repeticiones (> 2 filas).
- **D**: estados Pendiente/En progreso/Visto/No disponible, «Continuar», «Reiniciar», «Marcar visto/no visto» (perfil real); progreso de series en tarjetas (`N de M vistos`, denominador = episodios reproducibles, `availableEpisodeCount`); recomendaciones locales y explicables (`lib/recommend.ts`).
- **B**: título corto de carátula (`artworkTitle`), ajuste dinámico/ líneas/ elipsis ya cubiertos y probados; Artwork Studio validado contra servidor aislado con cuenta temporal (13/13: procedencia, candidatos, seleccionar archiva la anterior, aprobar, bloquear → 409 al regenerar, desbloquear, recomponer, restaurar, `confirm:true` obligatorio). Posters antiguos sin base (con acento rojo) quedan **pendientes de recomposición** (no se tocan).
- **Miniaturas**: causa de las 43 faltantes de Hunter × Hunter (E106–E148): el fallo (archivo en movimiento durante el escaneo) quedó **persistido** como `thumbFailed` y nunca se reintentaba. Corrección: un reintento por arranque. Las 43 miniaturas se añadieron a `data/thumbnails` (copiadas de la instancia aislada, sin sobrescribir) y la producción ya las sirve (0 faltantes).
- **Metadatos**: Hunter × Hunter: títulos de las 2 películas y 50 sinopsis (fuente en `episodes.json`). C y resto de Hunter × Hunter: la fuente consultada no trae resumen por episodio → pendientes (no se inventan). Kaiju No. 8 sigue pendiente de recuperación (archivos vacíos).

## Sincronización y aislamiento (servidor aislado, 2 `deviceId` del mismo perfil + otro perfil): 13/13
PIN incorrecto rechazado · favorito A→B · no visible en otro perfil · visto A→B · no visto B→A · reiniciar · sin token 401 · cambiar PIN exige PIN actual · PIN nuevo válido / viejo inválido · bloqueo temporal 429.

## Navegación con mando (Chrome headless, eventos de teclado reales)
Flechas entre chips y filas; Enter activa un filtro y cambia la URL; 25 flechas seguidas sin perder el foco; 0 elementos interactivos sin `data-focusable` en Inicio/Series/Búsqueda/Mi lista/Perfil; diálogo PIN: foco inicial en el teclado, 15 flechas sin escapar, confirmación con error de no coincidencia, Escape cierra.

## Rendimiento (mismo equipo Mac14,10, misma biblioteca, servidor aislado, copia de datos; `scratchpad/perf.mjs`)
| Métrica | Antes | Después |
|---|---|---|
| API (mediana/p95 ms): health, series, serie grande, temporada grande, búsqueda, index | 0.5–1.0 / ≤1.6 | 0.5–0.9 / ≤1.4 |
| CPU en reposo (media/máx) | 0.7 / 3.3 % | 0.4 / 1.5 % |
| RSS en reposo | 119 MB | 120 MB (una medición intermedia dio 206 MB por el reintento único de 43 miniaturas) |
| Direct Play TTFB ×1/×2/×3 | 3 / 5–6 / 4–10 ms | 3 / ~10 / 7–11 ms |
| Remux/audio-transcode (Magikano) listo | 21.2 s, CPU máx 114 % | 21.2 s, 114 % |
| Transcodificación vídeo (Jackie Chan S02E34) listo | 24.3 s, CPU máx 160 % | 24.3 s, 171 % |
Conclusión: **sin regresión apreciable**; no se declara mejora. Direct Play usa archivos de 24 MB ya en caché de disco (mide latencia, no ancho de banda sostenido). No se midieron: tiempos de carga de UI en navegador, 3 reproducciones transcodificadas simultáneas ni Control Center abierto bajo carga.

## Pendientes
**Ingeniería**: validación física Smart TV (ver `SMARTTV-CHECKLIST.md`); medición de carga de UI y de concurrencia con transcodificación; recomposición de posters antiguos sin base; los tests de DOM/teclado son lógica pura + E2E manual (no hay jsdom en el repo).
**Contenido**: sinopsis (Hunter × Hunter 98 restantes, C 11, Solo Leveling T2 13 y el resto de la biblioteca); Kaiju No. 8 (12 archivos vacíos, requiere originales); episodios ausentes (Dragon Ball T2 E15, Elfen Lied E9, Koi to Uso E8, Kokoro Connect E9, Martin Mystery T3 E11); Solo Leveling T2E02 (47 min, ¿doble episodio?).

## Activar el build
Recomendado **GO** tras reiniciar el servidor (`npm run start`): backend cambió (`contentType`, `resolutions`, `availableEpisodeCount`, `artworkTitle`, búsqueda, reintento de miniaturas, subtítulos limpios). Los datos del usuario (perfiles, progreso, favoritos, carátulas) no se migran ni se tocan. El frontend ya está construido en `frontend/dist`.
