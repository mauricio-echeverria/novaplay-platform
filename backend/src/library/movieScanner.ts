import fs from 'node:fs/promises';
import path from 'node:path';
import { getFormat } from './formats.js';
import { episodeId, movieId, movieKey, normalizeName } from './ids.js';
import type { ArtworkService } from './artwork/ArtworkService.js';
import type { MetadataProvider } from './metadata/provider.js';
import type { ScannedEpisode, ScannedSeries } from './scanner.js';
import type { LibraryIssue } from './types.js';

/** Carpetas/nombres que NO son la película: tráilers, extras, muestras. Se conservan en disco pero no se listan. */
const EXTRA_DIR = /^(?:trailers?|extras?|featurettes?|bonus|samples?|behind the scenes|deleted scenes|especiales)$/i;
const EXTRA_FILE = /(?:^|[\s._\-[(])(?:trailer|tr[áa]iler|teaser|sample|muestra|featurette)(?:$|[\s._\-\])])/i;
/** «Título (2009)» → año del nombre (evidencia del usuario). */
const YEAR_IN_NAME = /\((19|20)(\d{2})\)\s*$/;

interface VideoFile { abs: string; rel: string; name: string; extra: boolean; size: number; mtimeMs: number }

async function videosIn(dir: string, rel: string[], out: VideoFile[], depth = 0): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth < 2) await videosIn(abs, [...rel, e.name], out, depth + 1);
    } else if (e.isFile() && getFormat(e.name)) {
      try {
        const st = await fs.stat(abs);
        const inExtraDir = rel.some((r) => EXTRA_DIR.test(r));
        out.push({ abs, rel: [...rel, e.name].map(normalizeName).join('/'), name: normalizeName(e.name), extra: inExtraDir || EXTRA_FILE.test(e.name), size: st.size, mtimeMs: st.mtimeMs });
      } catch {
        /* desapareció durante el escaneo */
      }
    }
  }
}

/** Película principal entre varios archivos: versión aprobada → nombre normalizado `movie.*` → orden alfabético (el tamaño NO decide). */
export function pickMainFile(files: VideoFile[], preferred?: string): VideoFile | undefined {
  const rank = (f: VideoFile) => (preferred && (f.name === preferred || f.rel === preferred) ? 0 : /^movie\.[a-z0-9]+$/i.test(f.name) ? 1 : 2);
  return [...files].sort((a, b) => rank(a) - rank(b) || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))[0];
}

/**
 * Escanea media/peliculas. SOLO LECTURA. Cada película es una entidad independiente:
 *  - archivo suelto en la raíz  → una película (título = nombre del archivo);
 *  - carpeta «Título (Año)/»    → una película (movie.ext + metadata.json + poster/backdrop opcionales).
 * Se devuelve en el formato interno del catálogo (`ScannedSeries` con `kind:'movie'` y UN medio) para reutilizar
 * sin cambios sondas, miniaturas, artwork, streaming y progreso; la API pública la expone como MovieDto, nunca como serie.
 */
export async function scanMovies(root: string, metadataProvider: MetadataProvider, artworkService: ArtworkService): Promise<ScannedSeries[]> {
  let top;
  try {
    top = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  top.sort((a, b) => (a.name < b.name ? -1 : 1));
  const result: ScannedSeries[] = [];
  const seen = new Map<string, string>();

  for (const entry of top) {
    if (entry.name.startsWith('.')) continue;
    const abs = path.join(root, entry.name);
    const isDir = entry.isDirectory();
    if (!isDir && !(entry.isFile() && getFormat(entry.name))) continue;

    const files: VideoFile[] = [];
    if (isDir) await videosIn(abs, [], files);
    else {
      const st = await fs.stat(abs).catch(() => null);
      if (st) files.push({ abs, rel: normalizeName(entry.name), name: normalizeName(entry.name), extra: false, size: st.size, mtimeMs: st.mtimeMs });
    }
    if (files.length === 0) continue;

    const baseName = normalizeName(isDir ? entry.name : path.basename(entry.name, path.extname(entry.name)));
    const key = movieKey(baseName);
    const id = movieId(key);
    const display = baseName.replace(/\s*\((?:19|20)\d{2}\)\s*$/, '').trim();
    const issues: LibraryIssue[] = [];
    const issue = (kind: LibraryIssue['kind'], file: string, message: string, severity: LibraryIssue['severity'] = 'warning') => issues.push({ severity, kind, series: display, file, message });

    const dupOf = seen.get(id);
    if (dupOf) {
      // Se reporta en la película que ya ocupa ese ID (la omitida no genera entrada).
      const owner = result.find((r) => r.id === id);
      owner?.issues.push({ severity: 'warning', kind: 'duplicate-episode', series: owner.metadata.title ?? owner.folderName, file: normalizeName(entry.name), message: `Otra película con el mismo título («${normalizeName(entry.name)}») se conserva en disco sin listarse. Añade el año «(AAAA)» al nombre si son películas distintas.` });
      continue;
    }
    seen.set(id, normalizeName(entry.name));

    const metadata = isDir ? await metadataProvider.load(abs, baseName) : {};
    const episodeMeta = isDir ? await metadataProvider.loadEpisodes(abs) : new Map();
    const year = metadata.year ?? (() => { const m = YEAR_IN_NAME.exec(baseName); return m ? Number(`${m[1]}${m[2]}`) : undefined; })();
    if (year !== undefined) metadata.year = year;
    const title = metadata.title ?? display;
    metadata.title = title; // sin el año del nombre de carpeta

    const candidates = files.filter((f) => !f.extra);
    for (const f of files.filter((x) => x.extra)) issue('movie-extra', f.rel, 'Tráiler/extra: se conserva en disco pero no se lista como película.', 'info');
    const preferred = episodeMeta.get('1:1')?.preferredFile;
    const main = pickMainFile(candidates, preferred);
    if (!main) {
      issue('movie-extra', normalizeName(entry.name), 'La carpeta solo contiene tráilers o extras: no hay película principal.');
      continue;
    }
    for (const f of candidates) if (f !== main) issue('duplicate-episode', f.rel, `Posible versión alternativa de «${title}»: se usa «${main.rel}» y este archivo se conserva en disco sin listarse.`);

    const format = getFormat(main.name)!;
    const media: ScannedEpisode = {
      id: episodeId(id, 1, 1),
      season: 1,
      number: 1,
      title,
      hasFileTitle: true,
      fileName: main.name,
      relPath: main.rel,
      absPath: main.abs,
      format,
      sizeBytes: main.size,
      mtimeMs: main.mtimeMs,
    };

    // Archivo suelto: no hay carpeta propia, así que no se busca artwork local (la raíz es de todas las películas).
    const artDir = isDir ? abs : path.join(root, '.sin-carpeta', id);
    const artwork = await artworkService.resolve({ seriesId: id, seriesDir: artDir, names: [baseName, title], displayName: title, seasons: [] });
    for (const r of artwork.rejected) issues.push({ severity: 'warning', kind: 'artwork-rejected', series: title, file: r.file, message: `Imagen ignorada (${r.kind}): ${r.reason}.` });
    if (!isDir) issue('movie-extra', normalizeName(entry.name), `Película suelta: organízala con scripts/organize-movies.mjs para poder guardar metadatos y carátulas propias («${display}${year ? ` (${year})` : ''}/movie${format.extension}»).`, 'info');

    let addedAt = main.mtimeMs;
    try {
      const st = await fs.stat(abs);
      if (st.birthtimeMs > 0) addedAt = st.birthtimeMs;
    } catch {
      /* mtime */
    }
    result.push({ kind: 'movie', id, folderName: baseName, metadata, episodeMeta, artwork, addedAt, episodes: [media], issues, alternateCount: candidates.length - 1 });
  }
  return result;
}
