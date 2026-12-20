---
name: novaplay-cinema-experience
description: Experiencia de cine de NovaPlay — hero, omitir intro/créditos, siguiente episodio con cuenta atrás, Modo Ambiente, reproductor premium y preferencias de perfil. Úsala al tocar VideoPlayer, Hero, AmbientMode, UpNextCard o las preferencias autoSkip*/nextCountdown.
---
# novaplay-cinema-experience
Doc maestro: `docs/control-center/CINEMA-EXPERIENCE.md` (léelo; no lo dupliques).
- Lógica pura y probada en `frontend/src/lib/{segments,ambientMode,heroLogo}.ts`; el reproductor solo la conecta (`useSmartSkip`, `UpNextCard`, `EpisodePicker`).
- Reglas: nunca controles de siguiente episodio en películas; el avance automático respeta `autoplay` y «Cancelar»; el salto automático solo con intervalos **aprobados**; Ambient por dispositivo, nunca en `/watch`, `/pair`, `/connect`, `/remote`, ni con diálogos/vídeo; una tecla lo cierra sin actuar.
- Clases Tailwind con opacidad no estándar: `bg-white/[0.92]` (un `/92` no genera CSS y deja el botón invisible).
- Foco/Back: reutiliza `focusMemory` y `spatialNav`; no cambiar el foco al rotar el hero.
- Validar con servidor aislado (media clonada con `cp -c`), Chrome CDP y `Date.now` desplazado para probar inactividad. TV física: no declarar validada sin prueba real.
