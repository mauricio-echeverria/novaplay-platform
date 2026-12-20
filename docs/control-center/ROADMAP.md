# Roadmap NovaPlay (diseño, no implementado)

| # | Funcionalidad | Impacto | Complejidad | Riesgo | Dependencias / notas |
|---|---|---|---|---|---|
| 1 | Completar títulos/sinopsis de episodios (incremental por serie) | Alto | Baja | Bajo | `scripts/episode-metadata.mjs`, fuentes verificables, sin inventar |
| 2 | Edición de metadatos desde `/admin/metadata` (escritura atómica + copia previa) | Alto | Media | Medio | Validar con `sanitizeEpisode`; guardar `.bak` |
| 3 | Perfiles (nombre, avatar, favoritos, progreso, preferencias) | Alto | Alta | Alto | Tablas `profiles`, `profile_progress`, `profile_favorites` en SQLite; migración **desde localStorage por importación explícita**, nunca borrando el origen hasta verificar; sin autenticación obligatoria (selector tipo «¿quién ve?») |
| 4 | Continuar en otro dispositivo | Alto | Media | Medio | Requiere 3; posición por (perfil, episodio) con `updated_at`, gana la más reciente |
| 5 | Saltar intro/créditos, miniaturas al buscar | Medio | Alta | Medio | Detección por capítulos MKV o huellas; miniaturas sprite por episodio (coste de disco) |
| 6 | Películas/documentales | Medio | Media | Bajo | Nuevo tipo en escáner; reutiliza motor |
| 7 | Rutas multimedia múltiples, SMB/NFS | Medio | Media | Medio | `MEDIA_ROOT` → lista; el statfs ya es por volumen |
| 8 | Ubuntu/ARM64/AMD64, QSV/VAAPI | Medio | Media | Bajo | Detección ya abstraída en `encoder.ts`; verificar con codificación real; systemd unit |
| 9 | Android/Google TV | Medio | Alta | Medio | **Actualizado 2026-12-16:** el cliente real es un Chromecast HD (Google TV, WebView Chromium 159). PWA/TWA descartado como primer paso; POC de APK con WebView en [TV-APK-POC.md](TV-APK-POC.md) (sin implementar). Evidencia: [TV-DISCOVERY.md](TV-DISCOVERY.md) |
| 11 | Dirección estable del servidor (reserva DHCP → mDNS `_novaplay._tcp` → APK que redescubre) | Alto | Baja | Bajo | La IP del Mac cambió 4 veces en 7 días y cada cambio borra el `localStorage` (perfil/Connect) del cliente; anuncio mDNS `_novaplay._tcp` **ya implementado y activo** (2026-12-16); falta que la APK lo use |
| 12 | NovaPlay TV Bridge (adaptador Android TV Remote v2: encender, volumen, abrir NovaPlay) | Medio | Media | Medio | Solo con emparejamiento del usuario; sin dependencias nuevas sin aprobar; Cast descartado como primer paso |
| 13 | Validar Connect en el Chromecast real (QR, pairing, remoto, mando, fullscreen, audio/subtítulos) | Alto | Baja | Bajo | **Hecho en lo esencial (2026-12-16):** QR, emparejamiento y envío confirmados físicamente (iPhone + Chromecast). Quedan sin registrar autoplay sin gesto, mando, audio/subtítulos (TV-DISCOVERY §12) |
| 10 | Recomendaciones locales, modo maratón | Bajo | Baja | Bajo | Sobre progreso e historial |

Próxima fase recomendada: **1 → 2 → 3**.

| 14 | **NovaPlay TV APK** (WebView, descubrimiento automático por mDNS `_novaplay._tcp`) | Alto | Media | Medio | **v1.0.0 compilada y validada en emulador (2026-12-16)**; falta instalarla en el Chromecast (requiere autorización + depuración inalámbrica del usuario) y la validación física (`NOVAPLAY-TV.md` §13). Mejoras futuras: Media3, firma release, reproductor nativo para códecs problemáticos |
