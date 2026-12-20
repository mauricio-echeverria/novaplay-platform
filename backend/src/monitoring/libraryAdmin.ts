import fs from 'node:fs/promises';
import type { AdminLibraryResponse, AdminSeriesRow } from '../contracts/admin.js';
import type { LibraryService } from '../library/library.service.js';

/** Huecos de numeración dentro de cada temporada regular (1..máximo). No asume un total oficial: solo lo detectable. */
export function missingEpisodes(seasons: Array<{ number: number; numbers: number[] }>): AdminSeriesRow['missing'] {
  const out: AdminSeriesRow['missing'] = [];
  for (const s of seasons) {
    if (s.number <= 0 || s.numbers.length === 0) continue;
    const have = new Set(s.numbers);
    const max = Math.max(...s.numbers);
    const gaps: number[] = [];
    for (let n = 1; n <= max; n++) if (!have.has(n)) gaps.push(n);
    if (gaps.length) out.push({ season: s.number, numbers: gaps });
  }
  return out;
}

const uniq = (xs: Array<string | null | undefined>) => [...new Set(xs.filter((x): x is string => !!x))];

export async function buildAdminLibrary(library: LibraryService): Promise<AdminLibraryResponse> {
  const rows: AdminSeriesRow[] = [];
  const totals = { series: 0, episodes: 0, sizeBytes: 0, durationSeconds: 0, thumbnails: 0, probed: 0 };
  for (const dto of library.listSeries()) {
    const d = library.getSeries(dto.id);
    if (!d) continue;
    const eps = d.seasons.flatMap((s) => s.episodes);
    const size = eps.reduce((a, e) => a + e.sizeBytes, 0);
    const duration = eps.reduce((a, e) => a + (e.media?.durationSeconds ?? 0), 0);
    const probed = eps.filter((e) => e.media).length;
    const thumbs = eps.filter((e) => e.thumbnailUrl).length;
    const posterFile = library.resolveArtwork(dto.id, 'poster');
    let lastArtworkAt: number | null = null;
    if (posterFile) lastArtworkAt = await fs.stat(posterFile.path).then((s) => Math.round(s.mtimeMs), () => null);
    const warnings = library.getSeriesIssues(dto.id).map((i) => i.message);
    const codecWarnings = eps.filter((e) => e.media?.playbackWarning).length;
    if (codecWarnings) warnings.push(`${codecWarnings} episodio(s) con códecs poco compatibles con algunos navegadores/TV.`);
    if (probed < eps.length) warnings.push(`${eps.length - probed} episodio(s) sin análisis técnico todavía.`);
    rows.push({
      id: dto.id, name: dto.name, posterUrl: dto.posterUrl, backdropUrl: dto.backdropUrl, artworkSource: dto.artworkSource,
      seasons: d.seasons.length, episodes: eps.length, sizeBytes: size, durationSeconds: Math.round(duration), probedEpisodes: probed, thumbnails: thumbs,
      resolutions: uniq(eps.map((e) => (e.media?.width && e.media.height ? `${e.media.width}×${e.media.height}` : null))),
      videoCodecs: uniq(eps.map((e) => e.media?.videoCodec)), audioCodecs: uniq(eps.map((e) => e.media?.audioCodec)),
      missing: missingEpisodes(d.seasons.map((s) => ({ number: s.number, numbers: s.episodes.map((e) => e.number) }))),
      warnings, lastArtworkAt, hasMetadata: !!dto.description, codecWarnings,
    });
    totals.series++;
    totals.episodes += eps.length;
    totals.sizeBytes += size;
    totals.durationSeconds += duration;
    totals.thumbnails += thumbs;
    totals.probed += probed;
  }
  // Películas: filas con `kind: 'movie'` (sin temporadas; un único medio).
  let movieBytes = 0, movieSeconds = 0;
  for (const m of library.listMovies()) {
    movieBytes += m.sizeBytes; movieSeconds += m.durationSeconds ?? 0;
    const posterFile = library.resolveArtwork(m.id, 'poster');
    const lastArtworkAt = posterFile ? await fs.stat(posterFile.path).then((s) => Math.round(s.mtimeMs), () => null) : null;
    const warnings = library.getSeriesIssues(m.id).filter((i) => i.kind !== 'movie-extra' || i.severity !== 'info').map((i) => i.message);
    if (m.media?.playbackWarning) warnings.push('Códecs poco compatibles con algunos navegadores/TV.');
    if (!m.media) warnings.push('Sin análisis técnico todavía.');
    rows.push({
      id: m.id, kind: 'movie', name: m.title, posterUrl: m.posterUrl, backdropUrl: m.backdropUrl, artworkSource: m.artworkSource,
      seasons: 0, episodes: 1, sizeBytes: m.sizeBytes, durationSeconds: Math.round(m.durationSeconds ?? 0), probedEpisodes: m.media ? 1 : 0, thumbnails: m.thumbnailUrl ? 1 : 0,
      resolutions: m.media?.width && m.media.height ? [`${m.media.width}×${m.media.height}`] : [],
      videoCodecs: m.media?.videoCodec ? [m.media.videoCodec] : [], audioCodecs: m.media?.audioCodec ? [m.media.audioCodec] : [],
      missing: [], warnings, lastArtworkAt, hasMetadata: !!m.description, codecWarnings: m.media?.playbackWarning ? 1 : 0,
    });
  }
  const movieStats = { movies: library.listMovies().length, movieSizeBytes: movieBytes, movieDurationSeconds: Math.round(movieSeconds) };
  return { series: rows, totals: { ...totals, durationSeconds: Math.round(totals.durationSeconds), ...movieStats }, lastScanAt: library.getStats().lastScanAt, issues: library.getIssues() };
}
