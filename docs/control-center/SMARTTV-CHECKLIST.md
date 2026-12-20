# Checklist de validación física — Hisense (NovaPlay)

> **Nota 2026-12-16:** el cliente real registrado es un **Chromecast HD (Google TV)**, no un navegador Hisense; usa esta lista en la app que abre NovaPlay y ejecuta antes `node scripts/tv-diag-server.mjs` (ver `TV-DISCOVERY.md`).

Validación **pendiente** (estado PARTIAL hasta ejecutarla en el televisor real). ~10 minutos. Abre `http://<IP-del-Mac>:3000` en el navegador del TV (anota modelo y versión del navegador).

Marca ✅ / ❌ y, si falla, anota la pantalla y el botón del mando.

## Perfiles y PIN
- [ ] La pantalla de perfiles recibe el foco al abrir; ←/→ cambian de perfil, **OK** lo elige.
- [ ] Perfil con PIN: aparece el teclado numérico; con flechas llegas a cada tecla, **OK** pulsa, la tecla «borrar» funciona, «OK/Aceptar» envía.
- [ ] PIN incorrecto: mensaje de error; tras varios fallos aparece el bloqueo temporal.
- [ ] Perfil → «Editar perfil» → «Cambiar PIN»: el diálogo se abre con el foco en el teclado, **no** aparece ningún cuadro nativo del navegador; pide el PIN dos veces; **Atrás** lo cierra y devuelve el foco al botón.

## Navegación
- [ ] Inicio: ↑/↓ cambian de fila, ←/→ recorren la fila; al volver a una fila recuerda la última tarjeta.
- [ ] Catálogo: llegas a los filtros (tipo, resolución, género, década, orden) con las flechas; **OK** activa/desactiva; la URL/filtros se conservan al entrar a una serie y volver con **Atrás**.
- [ ] Buscador: puedes escribir con el teclado en pantalla; probar «s01e07» y «hunter 7»; los resultados de episodios abren la reproducción y «Ver serie» abre el detalle.
- [ ] Detalle de serie: selector de temporadas, lista de episodios, «Marcar visto/no visto» y «Reiniciar» accesibles con el mando.
- [ ] El anillo de foco es **grueso y visible a distancia** (en TV no se reduce).
- [ ] No hay elementos que el mando no pueda alcanzar ni lugares de los que no se pueda salir.

## Reproducción
- [ ] Un episodio MP4 directo inicia en < 5 s; ←/→ saltan, **OK** pausa, **Atrás** vuelve al detalle.
- [ ] Un MKV (p. ej. Solo Leveling T2 o Magikano): inicia (puede tardar al preparar); selector de audio/subtítulos accesible.
- [ ] Magikano: los subtítulos externos (.srt) se activan solos, sin basura y con tamaño legible (botones Pequeño/Normal/Grande en el panel).
- [ ] El progreso se guarda: sal y vuelve; aparece «Continuar».

## Rendimiento percibido
- [ ] Inicio y catálogo desplazan sin tirones (anota si hay saltos al mover el foco).
- [ ] El panel (Control Center) **no** debe abrirse en el TV.

Resultado: PASS / PARTIAL / FAIL · Modelo: ______ · Fecha: ______
