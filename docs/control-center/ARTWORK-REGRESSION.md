# Fase 6 · Bloque A — Regresión de carátulas: causa raíz

Evidencia recogida de `data/generated-artwork/*/meta.json`, fechas de archivo y código (sin regenerar nada).

## Hechos medidos
- 62 de 66 series tienen poster generado con `GENERATOR_VERSION=7`, `engine=2`, origen `auto`. 60 de ellos se escribieron en **una sola tanda el 2026-12-09 09:34–09:38**; ninguno ha cambiado desde (mtime). Los refrescos de catálogo del 13-12 no regeneraron nada.
- Akikan conserva `history/` (8 archivos): hasta el 09-12 08:21 el poster era una selección del administrador (`admin-selected`); a las 09:34:34 pasó a `auto` y **no hay archivo de historial de ese reemplazo** → la elección manual se perdió sin copia.
- Selección determinista (`candidateTimes` sin aleatoriedad): el cambio de imagen no es azar; cambió el algoritmo (motor 2: recorte por saliencia) y se aplicó en masa.

## Causa raíz (código)
1. `MediaProcessing.needsFrameArt` y `FrameArtworkService.generate` trataban `version` del generador o `name` distintos como "obsoleto" y **rehacían todo lo no fijado**. Subir `GENERATOR_VERSION` (o editar el `title` de `metadata.json`) regeneraba todas las carátulas automáticamente en el siguiente escaneo.
2. Las regeneraciones `auto` **no archivaban** la versión anterior (`if (kind !== 'auto') archive`), así que no había forma de volver atrás.
3. La puntuación técnica (nitidez, contraste, saliencia, duplicados) no sabe qué es un personaje: puede preferir ventanas, objetos o recortes cortados (Akikan, Ben-To, Bakuman…).
4. En la tanda del 09-12 la elección fijada de Akikan fue sobrescrita; con el código actual `pinned()` lo impide salvo `force`. No se puede demostrar qué build corrió esa tanda, solo que el resultado lo contradice.

Un refresco normal (`POST /api/library/refresh`) NO regenera: comprobado por mtimes y por la prueba nueva.

## Corrección aplicada (Bloque B, parte 1)
- Una imagen generada existente ya no se rehace por cambio de versión, de título ni por añadir episodios; solo si falta o el administrador usa `force`.
- Toda sobrescritura archiva antes la versión anterior (`history/`, límite 5 por tipo).
- Tests: `backend/test/artwork-preservation.test.ts` (3) y `phase2.test.ts` (versión antigua se conserva; poster ausente se regenera).
- El servidor del puerto 3000 ejecuta el build antiguo: el cambio rige tras reconstruir y reiniciar (autorización del usuario).

## Pendiente de la fase
Recomposición (poster con identidad NovaPlay sin reelegir fotograma), registro ampliado de procedencia, hoja de contactos y Artwork Studio, Bloques C–F.
