---
name: series-organization
description: Organiza y normaliza bibliotecas multimedia locales de NovaPlay mediante temporadas, renombrado de episodios (Season NN/SxxEyy.ext, Specials/S00Eyy) y validaciones de integridad SHA-256. Úsala cuando se añada una serie con carpetas o nombres no estándar, o el catálogo muestre episodios mal numerados o temporadas mezcladas.
---

# series-organization — normalizar series en NovaPlay

Usa **siempre** el script único `scripts/reorganize-series.mjs` (sirve para cualquier serie): no crear scripts por serie.
Es independiente del escáner de la app, que es de **solo lectura** y nunca mueve, renombra ni borra archivos.
Para metadatos ver `series-metadata`; para carátulas, `series-artwork`; para el flujo completo de una serie nueva, `series-onboarding`.

## Reglas inquebrantables
- Nunca modificar el contenido de un vídeo; solo `rename` (mover). Nunca copiar+borrar, nunca sobrescribir, nunca convertir formatos.
- Conservar el **número de episodio original** y la **extensión original**. No renumerar, no rellenar huecos (un episodio ausente se informa, no se inventa). No inventar títulos.
- Películas, OVAs y especiales **no son episodios regulares**: van a `Specials/` (temporada 0).
- Subtítulos: nunca borrarlos ni separarlos de su vídeo (mismo nombre base junto al vídeo). Si hay subtítulos, **detener el plan** y consultar: el script solo mueve vídeos.
- No seguir enlaces simbólicos.
- `--apply` solo con autorización explícita del usuario para esa serie (la simulación es siempre libre). Un archivo ambiguo se conserva intacto y se reporta.
- Borrar una carpeta vieja solo si queda vacía (un `.DS_Store` cuenta como basura; cualquier otra cosa la conserva).
- No tocar `poster.*`, `backdrop.*`, `logo.*`, `metadata.json` ni carátulas existentes. No hacer commits ni push.

## Estándar y convención de nombres
```text
media/serie/<Serie>/
├── poster.jpg  backdrop.jpg  metadata.json        (opcionales, ver series-artwork / series-metadata)
├── Season 01/S01E01.mp4            SxxEyy.ext (2 dígitos mínimo; 3+ si la temporada pasa de 99 episodios)
├── Season 02/S02E01 - Título.mp4   el título tras el código es opcional y solo se conserva si ya venía en el nombre
└── Specials/S00E01 - <título original>.mp4
```
Crear solo las temporadas que existan. No asumir una única temporada. Se reconocen como entrada: `S01E01`, `1x01`, `Episodio N`,
`Serie - 01` / `Serie 01` (número final), carpetas `Season N`, `Temporada N`, `S03`, `Specials`/`Especiales`. Se ignoran etiquetas
de release en los bordes (`[Grupo] … [sitio]`, `(1080p)`) y marcas de cierre (`12 FIN`, `24 END`). Los decimales (`Evangelion 1.0`)
y los números que forman parte del título **no** son números de episodio.

## Procedimiento
1. **Inspeccionar carpetas**: `ls -la media/serie/<Serie>` (ignorar `.DS_Store`). Leer `AGENTS.md` y `README.md` si no se conocen.
2. **Identificar la serie** y su estructura: ¿archivos sueltos?, ¿subcarpetas?, ¿qué contienen?
3. **Inventario** (solo lectura): `node scripts/reorganize-series.mjs "media/serie/<Serie>" --hash` — tamaño + SHA-256 de cada vídeo,
   guardado en `data/reorg/inventory/`. Para toda la biblioteca, hacer antes de mover cualquier cosa un inventario global (rutas, tamaños, SHA-256)
   y compararlo después: no debe perderse ningún hash.
4. **Identificar temporadas**: archivos sueltos en la raíz = temporada 1 (o la del `SxxEyy` del nombre). Una subcarpeta desconocida con vídeos
   **detiene el plan**: indicar su temporada con `--season "<subcarpeta>=<n>"`. Solo es inequívoco cuando el nombre lo dice (p. ej. `Serie Guilty`
   o `Serie II` junto a `Serie` = la continuación, temporada 2); si no, preguntar.
5. **Clasificar episodios y especiales**: los nombres sin número (películas, OVAs, "End of …") detienen el plan.
   - `--special "<archivo>=<n>"` → `Specials/S00E0n - <título original>.ext`. El `n` es una decisión (p. ej. cronológica): anotarla en el informe.
   - `--skip "<archivo>"` → se deja donde está.
6. **Duplicados y faltantes**: el dry-run lista los episodios faltantes por temporada (informar, no rellenar) y **aborta (código 2)** ante duplicados,
   destino existente, carpeta vs. archivo contradictorios o nombres sin número.
7. **Dry-run**: ejecutar sin `--apply` y revisar el plan completo `origen -> destino`. Resolver cada conflicto con el usuario; nunca elegir en silencio.
8. **Validación de conflictos y SHA-256**: el script verifica que no hay riesgo de sobrescritura y calcula SHA-256 + tamaño **antes**.
9. **Ejecución autorizada**: con NovaPlay en marcha (`./start.sh`; o `--catalog http://localhost:<puerto>`):
   `node scripts/reorganize-series.mjs "media/serie/<Serie>" [flags] --apply`. Mueve con `rename`, recalcula SHA-256 **después**, compara,
   limpia carpetas vacías. Código 3 = algún hash difiere: **parar e informar**.
10. **Manifiesto de migración**: se guarda en `data/reorg/<serie>-<fecha>.json` (nunca en `media/`) con origen, destino, tamaño, SHA-256 y el ID previo (`fromId`).
    Permite **revertir**: `node scripts/reorganize-series.mjs --revert data/reorg/<manifiesto>.json` (simulación) y con `--apply` devuelve cada archivo a su sitio
    verificando SHA-256 y sin sobrescribir; retira el manifiesto (`.reverted`). Limitación: el progreso guardado con los IDs nuevos no vuelve solo a los antiguos.
11. **Preservar el progreso**: el backend publica las migraciones en `/api/library/aliases` y el navegador reasigna una sola vez el progreso guardado antes de la
    reorganización. Si el script avisa de que no pudo consultar el catálogo, decirlo: ese progreso no se podrá migrar. Favoritos no cambian (IDs de serie estables).
12. **Actualizar el catálogo**: *Actualizar* en la UI o `POST /api/library/refresh`; comprobar `GET /api/series` (temporadas y episodios esperados),
    `GET /api/library/issues` (sin incidencias de numeración) y `pendingJobs: 0`. Las cantidades se calculan por el escáner: **no hardcodearlas** en ningún sitio.
13. **Idempotencia**: ejecutar de nuevo (sin y con `--apply`): debe responder «Nada que hacer», sin cambios ni manifiesto nuevo.
14. **Informe final**: estructura inicial y final, episodios por temporada, faltantes, decisiones (temporadas/especiales), SHA-256 (N/N), carpetas eliminadas,
    manifiesto generado, archivos ambiguos dejados intactos y limitaciones.

## Códigos de salida
`0` ok / nada que hacer · `2` plan con problemas (nada movido) · `3` verificación SHA-256 fallida · `1` error de uso o de E/S.

## Reglas permanentes (corrección de organización, dic-2026)
- **Detecta la temporada en las carpetas de origen**: «Serie II», «Serie Abnormal», «Season 2», o una pista en el nombre («(S3 Parte 2)»). El escáner entiende sufijos romanos II–X en carpetas y nombres.
- **Temporadas partidas en partes**: el número del archivo es relativo a la parte. Calcula el real con la fuente (p. ej. Dr. Stone New World parte 2 = S03E12–22) y usa `reorganize-series.mjs --season ".=3" --offset ".=11"`. Nunca numeres por orden de archivo.
- **Especial vs película**: OVAs/extras/recapitulativos → `Specials/S00Eyy`; las películas van a Specials hasta que exista biblioteca de películas. Nunca como episodio regular.
- **Numeración ambigua** (sin número, número relativo a parte, clip sin identificar): NO se asigna número definitivo. El escáner lo muestra como `pending-classification` en Especiales (S00) hasta que el administrador lo resuelva.
- **Duplicados potenciales** (`Serie 09` vs `Serie 9`): compara tamaño, duración, SHA-256, FFprobe y fotogramas. Mismo contenido en otra codificación = versión alternativa: se mueve solo la mejor al episodio, la otra se conserva en disco (el escáner la omite y la reporta como `duplicate-episode`). Jamás se borra ni se renumera como otro episodio.
- Antes de mover: copia de SQLite (`VACUUM INTO`) + metadatos afectados en `data/backups/`, dry-run con `--hash`, y comprueba si hay progreso/favoritos con los IDs viejos (ID = serie+temporada+número; si cambian, usa `--catalog` para migrar).
