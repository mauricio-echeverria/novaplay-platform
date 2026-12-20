import fs from 'node:fs/promises';
import path from 'node:path';
import { getFormat, type FormatInfo } from './formats.js';
import { episodeId, normalizeName, seriesId as makeSeriesId } from './ids.js';
import { parseFileName, parseSeasonFolder, parseTrailingNumber, seasonFromRomanFolder } from './parser.js';
import type { ArtworkService, ResolvedArtwork } from './artwork/ArtworkService.js';
import type { MetadataProvider } from './metadata/provider.js';
import type { EpisodeMetadata, LibraryIssue, SeriesMetadata } from './types.js';

export interface ScannedEpisode {
  id: string;
  season: number;
  number: number;
  /** Título limpio del nombre de archivo; «Episodio N» si no había nada útil. */
  title: string;
  /** true si `title` viene del nombre del archivo (no es el genérico). */
  hasFileTitle: boolean;
  fileName: string;
  /** Ruta relativa a la carpeta de la serie ("Season 01/S01E01.mp4"); sirve para migrar IDs antiguos. */
  relPath: string;
  /** Ruta absoluta INTERNA. No se expone por la API. */
  absPath: string;
  format: FormatInfo;
  sizeBytes: number;
  mtimeMs: number;
}

export interface ScannedSeries {
  /** `movie` = película (un solo medio, entidad independiente). Ausente = serie. */
  kind?: 'movie';
  /** Película: otros archivos (versiones alternativas) conservados sin listar. */
  alternateCount?: number;
  id: string;
  folderName: string;
  metadata: SeriesMetadata;
  /** Metadatos por episodio (episodes.json), indexados por "temporada:número". */
  episodeMeta: Map<string, EpisodeMetadata>;
  artwork: ResolvedArtwork;
  addedAt: number;
  episodes: ScannedEpisode[]; // ordenados por temporada y episodio
  issues: LibraryIssue[];
}

const foldTokens = (t: string) =>
  t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
const naturalCompare = (a: string, b: string) => collator.compare(a, b);

interface RawFile {
  absPath: string;
  relPath: string; // relativo a la carpeta de la serie, separado por "/"
  fileName: string;
  folders: string[]; // carpetas intermedias entre la serie y el archivo
  format: FormatInfo;
  sizeBytes: number;
  mtimeMs: number;
}

async function walk(dir: string, folders: string[], out: RawFile[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return; // carpeta ilegible o eliminada durante el escaneo
  }
  entries.sort((a, b) => naturalCompare(a.name, b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue; // ocultos, .DS_Store, ._resource-forks
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(abs, [...folders, entry.name], out);
    } else if (entry.isFile()) {
      const format = getFormat(entry.name);
      if (!format) continue;
      try {
        const st = await fs.stat(abs);
        out.push({
          absPath: abs,
          relPath: [...folders, entry.name].map(normalizeName).join('/'),
          fileName: normalizeName(entry.name),
          folders,
          format,
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
        });
      } catch {
        // archivo desapareció entre readdir y stat
      }
    }
  }
}

function seasonFromFolders(folders: string[]): number | undefined {
  for (let i = folders.length - 1; i >= 0; i--) {
    const s = parseSeasonFolder(folders[i]!);
    if (s !== undefined) return s;
  }
  // Carpetas de origen sin normalizar («Rosario+Vampire II»): el número romano final indica la temporada.
  for (let i = folders.length - 1; i >= 0; i--) {
    const s = seasonFromRomanFolder(folders[i]!);
    if (s !== undefined) return s;
  }
  return undefined;
}

interface BuiltEpisodes {
  episodes: ScannedEpisode[];
  issues: LibraryIssue[];
}

/**
 * Convierte archivos en episodios. Reglas:
 *  - La temporada sale del código del archivo (S02E05, 2x05) o, si no lo tiene, de la carpeta (Season 02 / Temporada 2 / Specials).
 *  - Si carpeta y archivo se CONTRADICEN, se asigna según el archivo pero se REPORTA (nunca en silencio).
 *  - Dos archivos para el mismo episodio: gana el primero (orden natural); el resto se omite y se reporta.
 *  - Sin número de episodio: se numeran a continuación del mayor y se informa.
 *  - Los huecos de numeración se respetan (no se inventan episodios).
 */
function buildEpisodes(seriesId: string, seriesName: string, files: RawFile[], episodeMeta?: Map<string, EpisodeMetadata>): BuiltEpisodes {
  const issues: LibraryIssue[] = [];
  const issue = (kind: LibraryIssue['kind'], file: string, message: string, severity: LibraryIssue['severity'] = 'warning') =>
    issues.push({ severity, kind, series: seriesName, file, message });

  const nameTokens = new Set(foldTokens(seriesName));
  const trailing = files.map((f) => ({ f, t: parseFileName(f.fileName).episode === undefined ? parseTrailingNumber(f.fileName) : undefined }));
  const prefixCount = new Map<string, number>();
  for (const { t } of trailing) if (t) prefixCount.set(foldTokens(t.prefix).join(' '), (prefixCount.get(foldTokens(t.prefix).join(' ')) ?? 0) + 1);

  const parsed = files.map((f) => {
    const p = parseFileName(f.fileName);
    const folderSeason = seasonFromFolders(f.folders);
    if (p.season !== undefined && folderSeason !== undefined && p.season !== folderSeason) {
      issue('season-mismatch', f.relPath, `La carpeta indica la temporada ${folderSeason} pero el archivo es S${String(p.season).padStart(2, '0')}: se asignó a la temporada ${p.season} (según el nombre del archivo). Revisa o mueve el archivo.`);
    }
    let season = p.season ?? folderSeason;
    let episode = p.episode;
    let pending: string | undefined;
    if (episode === undefined) {
      const t = trailing.find((x) => x.f === f)?.t;
      const tokens = t ? foldTokens(t.prefix) : [];
      const trusted = !!t && (tokens.some((w) => w.length >= 3 && nameTokens.has(w)) || (prefixCount.get(tokens.join(' ')) ?? 0) >= 2);
      if (t && trusted) {
        if (t.part) {
          pending = `El nombre indica «Temporada ${t.part.season}, parte ${t.part.part}» y el número (${t.episode}) es relativo a la parte, no a la temporada: no se asigna un número definitivo.`;
        } else {
          episode = t.episode;
          season = p.season ?? folderSeason ?? t.season ?? 1;
        }
      }
    }
    return { f, season: season ?? 1, episode, title: p.title, seasonKnown: season !== undefined, pending };
  });

  // Sin número reconocible: si la carpeta fija la temporada se numeran a continuación del mayor (como siempre);
  // si no hay ninguna pista (ni carpeta ni nombre) NO se inventa un episodio de la temporada 1: quedan «pendientes de clasificar»
  // en Especiales (S00) hasta que el administrador los renombre.
  const maxBySeason = new Map<number, number>();
  for (const p of parsed) {
    if (p.episode !== undefined) maxBySeason.set(p.season, Math.max(maxBySeason.get(p.season) ?? 0, p.episode));
  }
  const unnumbered = parsed.filter((p) => p.episode === undefined).sort((a, b) => naturalCompare(a.f.relPath, b.f.relPath));
  for (const p of unnumbered) {
    if (!p.seasonKnown) p.season = 0;
    const next = (maxBySeason.get(p.season) ?? 0) + 1;
    maxBySeason.set(p.season, next);
    p.episode = next;
    if (!p.seasonKnown) {
      issue('pending-classification', p.f.relPath, `${p.pending ?? 'No se reconoce temporada ni episodio.'} Se muestra provisionalmente en Especiales (S00E${String(next).padStart(2, '0')}). Revísalo desde el panel de administración o renómbralo a SxxEyy.`);
    } else {
      issue('no-episode-number', p.f.relPath, `Sin número de episodio reconocible: se numeró como episodio ${next} de la temporada ${p.season}. Renómbralo a S${String(p.season).padStart(2, '0')}E${String(next).padStart(2, '0')}.`, 'info');
    }
  }

  // Mismo episodio en varios archivos, orden determinista (el tamaño NO decide: más grande no es mejor):
  // 1) versión aprobada (`preferredFile` en episodes.json) · 2) nombre normalizado SxxEyy · 3) orden alfabético de ruta.
  const preferred = (season: number, episode: number, f: RawFile) => {
    const want = episodeMeta?.get(`${season}:${episode}`)?.preferredFile;
    return want !== undefined && (want === f.relPath || want === f.fileName) ? 0 : 1;
  };
  const rank = (f: RawFile) => (/^S\d+E\d+/i.test(f.fileName) ? 0 : 1);
  const sorted = [...parsed].sort(
    (a, b) => a.season - b.season || a.episode! - b.episode! || preferred(a.season, a.episode!, a.f) - preferred(b.season, b.episode!, b.f) || rank(a.f) - rank(b.f) || (a.f.relPath < b.f.relPath ? -1 : a.f.relPath > b.f.relPath ? 1 : 0),
  );
  const seen = new Map<string, string>();
  const episodes: ScannedEpisode[] = [];
  for (const { f, season, episode, title } of sorted) {
    const key = `${season}:${episode}`;
    const first = seen.get(key);
    if (first) {
      issue('duplicate-episode', f.relPath, `Posible versión alternativa de S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}: se usa «${first}» y este archivo se conserva en disco pero no se lista (no se borra ni se renumera).`);
      continue;
    }
    seen.set(key, f.relPath);
    episodes.push({
      id: episodeId(seriesId, season, episode!),
      season,
      number: episode!,
      title: title || `Episodio ${episode}`,
      hasFileTitle: !!title,
      fileName: f.fileName,
      relPath: f.relPath,
      absPath: f.absPath,
      format: f.format,
      sizeBytes: f.sizeBytes,
      mtimeMs: f.mtimeMs,
    });
  }
  return { episodes, issues };
}

/** Carpetas de primer nivel que son temporadas ("Season 01", "Temporada 2", "Specials"). */
async function seasonDirs(seriesDir: string): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  try {
    for (const e of await fs.readdir(seriesDir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const n = parseSeasonFolder(e.name);
      if (n !== undefined) out.set(n, [...(out.get(n) ?? []), path.join(seriesDir, e.name)]);
    }
  } catch {
    /* sin carpetas de temporada */
  }
  return out;
}

/**
 * Escanea mediaRoot: cada subcarpeta de primer nivel es una serie. SOLO LECTURA: nunca mueve, renombra ni borra.
 * No sigue enlaces simbólicos. Series sin vídeos no se incluyen.
 */
export async function scanLibrary(
  mediaRoot: string,
  metadataProvider: MetadataProvider,
  artworkService: ArtworkService,
): Promise<ScannedSeries[]> {
  let top;
  try {
    top = await fs.readdir(mediaRoot, { withFileTypes: true });
  } catch {
    return []; // carpeta inexistente: biblioteca vacía
  }

  const result: ScannedSeries[] = [];
  for (const entry of top) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(mediaRoot, entry.name);
    const files: RawFile[] = [];
    await walk(dir, [], files);
    if (files.length === 0) continue;

    const folderName = normalizeName(entry.name);
    const id = makeSeriesId(folderName);
    const metadata = await metadataProvider.load(dir, folderName);
    const episodeMeta = await metadataProvider.loadEpisodes(dir);
    const displayName = metadata.title ?? folderName;
    const { episodes, issues } = buildEpisodes(id, displayName, files, episodeMeta);

    const dirsBySeason = await seasonDirs(dir);
    const seasons = [...new Set(episodes.map((e) => e.season))].sort((a, b) => a - b).map((n) => ({ number: n, dirs: dirsBySeason.get(n) ?? [] }));
    const artwork = await artworkService.resolve({
      seriesId: id,
      seriesDir: dir,
      names: [folderName, ...(metadata.title ? [metadata.title] : [])],
      displayName,
      seasons,
    });
    for (const r of artwork.rejected) {
      issues.push({ severity: 'warning', kind: 'artwork-rejected', series: displayName, file: r.file, message: `Imagen ignorada (${r.kind}): ${r.reason}.` });
    }

    let addedAt = Math.min(...files.map((f) => f.mtimeMs));
    try {
      const st = await fs.stat(dir);
      if (st.birthtimeMs > 0) addedAt = st.birthtimeMs;
    } catch {
      /* usa el mtime mínimo */
    }

    result.push({ id, folderName, metadata, episodeMeta, artwork, addedAt, episodes, issues });
  }
  result.sort((a, b) => naturalCompare(a.folderName, b.folderName));
  return result;
}
