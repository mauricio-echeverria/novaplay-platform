---
name: novaplay-smart-skip
description: Smart Skip de NovaPlay — detección de intros/créditos por huella de audio, aprobación, edición manual y API. Úsala al tocar backend/src/smartskip, media_segments, /api/episodes/:id/segments o /admin/smart-skip, o al diagnosticar «no aparece Omitir intro».
---
# novaplay-smart-skip
- Detector: `backend/src/smartskip/fingerprint.ts` (FFT, 32 bits/fotograma, tramo común más largo) + `SegmentService.ts` (cola de fondo, `nice`, espera si hay reproducción activa, consenso entre vecinos). Pruebas: `backend/test/smartskip.test.ts` (audio sintético + FFmpeg real).
- Principios: **no inventar** (sin tramo repetido → sin resultado); detecciones **pendientes** hasta aprobar; lo manual manda y no se pisa; recap solo manual; nada arranca solo.
- Tablas: `media_segments(episode_id, kind, start_s, end_s, source, confidence, status)`, `segment_analysis`, `cinema_stats`.
- API pública: `GET /api/episodes/:id/segments` (solo aprobados), `POST /api/cinema/event` (lista cerrada). Admin (`/api/admin/smart-skip/*`): sesión + CSRF + `confirm:true` + auditoría.
- Diagnóstico «no aparece el botón»: ¿episodio analizado? (`/admin/smart-skip`) → ¿intervalo aprobado? → ¿el tiempo actual está dentro (el botón se oculta 1,5 s antes del fin)? → ¿hay duración sondeada?
- Cambio de episodio en disco (tamaño distinto) → se reanaliza; reprocesar reemplaza lo automático, nunca lo manual.
