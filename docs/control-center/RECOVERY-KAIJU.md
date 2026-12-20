# Kaiju No. 8 — 12 archivos vacíos

## Evidencia (sin conjeturas)
- `media/serie/Kaiju No 8/Season 01/S01E01.mkv … S01E12.mkv`: **12 archivos de 0 bytes**, los únicos vacíos de toda la biblioteca (2.302 episodios, 2.290 válidos).
- Fechas de creación = modificación: **2025-10-07 00:55 → 01:26**, un archivo cada ~2 min 10 s (secuencia regular, de E01 a E12). El último acceso es el 2026-12-08.
- Nombres originales (manifiesto de reorganización `data/reorg/Kaiju_No_8-2026-12-09T11-42-53-242Z.json`): `Kaiju No 8 - NN [BD][1080P][DUAL][]Animelv.net].mkv`. Ya figuraban con **size 0 y SHA-256 `e3b0c442…b855` (el de un archivo vacío) antes de renombrarlos**: la reorganización de NovaPlay solo renombró y verificó; no los vació.
- Búsqueda de copias válidas: solo dentro de `<carpeta-de-trabajo>` (ubicación autorizada). **No hay ninguna copia con contenido.** No se buscó fuera del proyecto ni se descargó nada.

## Causa
**Sin evidencia suficiente.** Lo único demostrable es que los archivos ya estaban vacíos el 2026-12-09 y que las fechas son de octubre de 2025, así que el vaciado ocurrió al copiarlos o descargarlos, no en NovaPlay. Cuál herramienta o interrupción lo provocó no se puede saber con lo que hay en disco.

## Qué hacer
Hay que **recuperar los 12 originales** (fuente de la descarga o copia de seguridad del usuario) y colocarlos en una carpeta fuera de la serie, por ejemplo `~/Desktop/kaiju-copias/`.

```bash
cd <raiz-del-proyecto>
node scripts/recover-empty.mjs "Kaiju No 8" ~/Desktop/kaiju-copias          # simulación
node scripts/recover-empty.mjs "Kaiju No 8" ~/Desktop/kaiju-copias --apply  # aplica
```

- Empareja por número de episodio (`S01E01`, `1x01` o « - 01 »), valida cada copia con ffprobe (vídeo + duración ≥ 60 s), copia a un temporal junto al destino, verifica tamaño y SHA-256 y renombra de forma atómica. Solo sustituye archivos de 0 bytes; nunca toca la carpeta de origen ni archivos con contenido.
- Los IDs de episodio salen de serie + temporada + número (no del archivo), así que **se conservan metadatos, favoritos y progreso**.
- Registro del resultado: `data/recovery/`. Después: `/admin/library` → «Actualizar biblioteca» y comprobar en **Integridad** (0 vacíos). Las miniaturas y carátulas generadas se rehacen solas.
- Mientras tanto, la interfaz muestra «Contenido no disponible: el archivo está vacío» y no intenta reproducirlos.
