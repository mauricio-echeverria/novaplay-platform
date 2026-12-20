import { foldText, parseEpisodeQuery } from './search.js';
import { resolutionCounts } from './resolution.js';
import fsSync from 'node:fs';
import path from 'node:path';
import { episodeSignature, type MediaProcessing } from '../media/MediaProcessing.js';
import { assessPlayback } from '../media/probe.js';
import type { ArtworkService, FileRef } from './artwork/ArtworkService.js';
import { ID_PATTERN, legacyEpisodeId, normalizeName, seasonId } from './ids.js';
import { episodeKey, type MetadataProvider } from './metadata/provider.js';
import { seasonLabel } from './parser.js';
import { scanLibrary, type ScannedSeries } from './scanner.js';
import { scanMovies } from './movieScanner.js';
import { resolutionBucket } from './resolution.js';
import type {
  EpisodeDto,
  EpisodeSearchHit,
  LibraryIssue,
  LibraryStats,
  MovieDto,
  RefreshChanges,
  SeasonDto,
  SeasonWithEpisodesDto,
  SeriesDetailDto,
  SeriesDto,
} from './types.js';

/** Minúsculas sin acentos, para comparar textos de búsqueda. */

/** Archivo interno + raíz absoluta dentro de la cual está permitido servirlo. */
export interface ServableFile {
  path: string;
  root: string;
}

interface SeriesEntry {
  dto: SeriesDto;
  detail: SeriesDetailDto;
  images: { poster?: ServableFile; backdrop?: ServableFile; logo?: ServableFile; seasonPosters: Map<number, ServableFile> };
}

interface Snapshot {
  series: SeriesDto[];
  seriesById: Map<string, SeriesEntry>;
  episodesById: Map<string, { dto: EpisodeDto; absPath: string; thumb?: ServableFile; root: string }>;
  /** Películas (entidades independientes). Su medio también está en episodesById para reutilizar streaming/progreso. */
  movies: MovieDto[];
  movieImages: Map<string, SeriesEntry['images']>;
  /** ID antiguo (basado en ruta) -> ID actual; para migrar el progreso tras reorganizar archivos. */
  aliases: Record<string, string>;
  migrations: Migration[];
  issues: LibraryIssue[];
  issuesBySeries: Map<string, LibraryIssue[]>;
  scanned: Map<string, ScannedSeries>;
  scannedAt: number | null;
}

const EMPTY: Snapshot = { series: [], seriesById: new Map(), episodesById: new Map(), movies: [], movieImages: new Map(), aliases: {}, migrations: [], issues: [], issuesBySeries: new Map(), scanned: new Map(), scannedAt: null };

export interface LibraryOptions {
  mediaRoot: string;
  /** media/peliculas (opcional): biblioteca de películas independiente. */
  moviesRoot?: string;
  projectRoot: string;
  metadataProvider: MetadataProvider;
  artwork: ArtworkService;
  media: MediaProcessing;
  /** Raíz de data/thumbnails (para validar las miniaturas servidas). */
  thumbnailsDir: string;
  /** data/reorg: manifiestos de reorganizaciones físicas (para migrar IDs antiguos). */
  reorgDir: string;
  scanIntervalSeconds: number;
  log?: (msg: string) => void;
}

export interface Migration {
  /** Nombre del manifiesto (identifica la operación; el cliente recuerda cuáles ya aplicó). */
  id: string;
  /** epoch ms de la reorganización: solo el progreso guardado ANTES de esa fecha se reasigna. */
  appliedAt: number;
  /** ID anterior -> ID actual. */
  map: Record<string, string>;
}

/**
 * Lee los manifiestos de scripts/reorganize-series.mjs. Cada movimiento aporta dos IDs anteriores posibles:
 * `fromId` (el que tenía en el catálogo justo antes) y el legado basado en ruta (manifiestos antiguos).
 */
function loadMigrations(scanned: ScannedSeries[], reorgDir: string): Migration[] {
  let files: string[];
  try {
    files = fsSync.readdirSync(reorgDir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const out: Migration[] = [];
  for (const f of files) {
    try {
      const m = JSON.parse(fsSync.readFileSync(path.join(reorgDir, f), 'utf8')) as {
        series?: string;
        appliedAt?: string;
        moves?: Array<{ from?: string; to?: string; fromId?: string }>;
      };
      const series = scanned.find((s) => s.folderName === normalizeName(m.series ?? ''));
      if (!series) continue;
      const byRelPath = new Map(series.episodes.map((e) => [e.relPath, e.id]));
      const map: Record<string, string> = {};
      for (const mv of m.moves ?? []) {
        if (typeof mv.from !== 'string' || typeof mv.to !== 'string') continue;
        const target = byRelPath.get(normalizeName(mv.to));
        if (!target) continue;
        const legacy = legacyEpisodeId(series.id, normalizeName(mv.from));
        if (legacy !== target) map[legacy] = target;
        if (typeof mv.fromId === 'string' && ID_PATTERN.test(mv.fromId) && mv.fromId !== target) map[mv.fromId] = target;
      }
      if (Object.keys(map).length) out.push({ id: f, appliedAt: Date.parse(m.appliedAt ?? '') || 0, map });
    } catch {
      /* manifiesto ilegible: se ignora */
    }
  }
  return out;
}

/** Alias que el servidor aplica al resolver un ID: nunca pisa un ID que hoy es un episodio real. */
function effectiveAliases(migrations: Migration[], currentIds: Set<string>): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const mg of migrations) for (const [from, to] of Object.entries(mg.map)) if (!currentIds.has(from)) aliases[from] = to;
  return aliases;
}

export class LibraryService {
  private snapshot: Snapshot = EMPTY;
  private inflight: Promise<RefreshChanges> | null = null;
  private rerun = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: LibraryOptions) {
    // Cuando termina el procesamiento multimedia en segundo plano, se republica el catálogo.
    opts.media.setOnChanged(() => this.requestRefresh());
  }

  get mediaRoot(): string {
    return this.opts.mediaRoot;
  }

  get media(): MediaProcessing {
    return this.opts.media;
  }

  get artwork(): ArtworkService {
    return this.opts.artwork;
  }

  /** Serie tal como la vio el escáner (uso interno: acciones de administración). */
  getScanned(id: string): ScannedSeries | undefined {
    return this.snapshot.scanned.get(id);
  }

  getSeriesIssues(id: string): LibraryIssue[] {
    return this.snapshot.issuesBySeries.get(id) ?? [];
  }

  private ref(f: FileRef | undefined, movie = false): ServableFile | undefined {
    if (!f) return undefined;
    return { path: f.path, root: f.root === 'media' ? (movie ? this.opts.moviesRoot ?? this.opts.mediaRoot : this.opts.mediaRoot) : this.opts.artwork.generatedDir };
  }

  private buildSnapshot(scanned: ScannedSeries[], now: number): Snapshot {
    const { media } = this.opts;
    const episodesById: Snapshot['episodesById'] = new Map();
    const seriesById: Snapshot['seriesById'] = new Map();
    const movies: MovieDto[] = [];
    const movieImages: Snapshot['movieImages'] = new Map();
    const issues: LibraryIssue[] = [];
    const issuesBySeries = new Map<string, LibraryIssue[]>();

    for (const s of scanned) {
      issues.push(...s.issues);
      issuesBySeries.set(s.id, s.issues);
      const name = s.metadata.title ?? s.folderName;
      const art = s.artwork;
      if (s.kind === 'movie') {
        const ep = s.episodes[0]!;
        const sig = episodeSignature(ep);
        const info = media.getInfo(s.id, { id: ep.id, sig });
        const thumb = media.thumbnail(s.id, { id: ep.id, season: 1, number: 1, sig });
        const m = s.metadata;
        const epDto: EpisodeDto = {
          movie: true, id: ep.id, seriesId: s.id, seriesName: name, season: 1, number: 1, title: name, hasTitle: true,
          ...(m.year ? { year: m.year } : {}),
          ...(m.description ? { description: m.description } : {}),
          fileName: ep.fileName, extension: ep.format.extension, mimeType: ep.format.mimeType,
          playable: ep.sizeBytes > 0 && (ep.format.playable || this.media.tools !== null),
          available: ep.sizeBytes > 0, sizeBytes: ep.sizeBytes, streamUrl: `/api/stream/${ep.id}`,
          thumbnailUrl: thumb ? `/api/episodes/${ep.id}/thumbnail?v=${thumb.version}` : null,
          media: info ? { ...info, playbackWarning: this.media.tools ? null : assessPlayback(info) } : null,
          previousEpisodeId: null, nextEpisodeId: null,
        };
        episodesById.set(ep.id, { dto: epDto, absPath: ep.absPath, root: this.opts.moviesRoot ?? this.opts.mediaRoot, thumb: thumb ? { path: thumb.path, root: this.opts.thumbnailsDir } : undefined });
        movies.push({
          id: s.id, mediaId: ep.id, title: name,
          ...(m.originalTitle ? { originalTitle: m.originalTitle } : {}), ...(m.alternativeTitles ? { alternativeTitles: m.alternativeTitles } : {}),
          ...(m.year ? { year: m.year } : {}), ...(m.description ? { description: m.description } : {}),
          genres: m.genres ?? [],
          ...(m.director ? { director: m.director } : {}), ...(m.studio ? { studio: m.studio } : {}), ...(m.country ? { country: m.country } : {}),
          ...(m.language ? { language: m.language } : {}), ...(m.contentRating ? { contentRating: m.contentRating } : {}),
          ...(m.releaseDate ? { releaseDate: m.releaseDate } : {}), ...(m.contentType ? { contentType: m.contentType } : {}),
          durationSeconds: info?.durationSeconds ?? null,
          resolution: resolutionBucket(info?.width, info?.height),
          sizeBytes: ep.sizeBytes, available: ep.sizeBytes > 0, playable: epDto.playable, fileName: ep.fileName, addedAt: s.addedAt, media: epDto.media,
          posterUrl: art.poster ? `/api/movies/${s.id}/poster?v=${art.poster.version}` : null,
          backdropUrl: art.backdrop ? `/api/movies/${s.id}/backdrop?v=${art.backdrop.version}` : null,
          logoUrl: art.logo ? `/api/movies/${s.id}/logo?v=${art.logo.version}` : null,
          thumbnailUrl: epDto.thumbnailUrl,
          hasCustomPoster: art.hasCustomPoster, hasCustomBackdrop: art.hasCustomBackdrop, artworkSource: art.source,
          alternateCount: s.alternateCount ?? 0,
        });
        movieImages.set(s.id, { poster: this.ref(art.poster, true), backdrop: this.ref(art.backdrop, true), logo: this.ref(art.logo, true), seasonPosters: new Map() });
        continue;
      }
      const bySeason = new Map<number, SeasonWithEpisodesDto>();
      const flat: EpisodeDto[] = [];

      for (const ep of s.episodes) {
        const sig = episodeSignature(ep);
        const em = s.episodeMeta.get(episodeKey(ep.season, ep.number));
        const info = media.getInfo(s.id, { id: ep.id, sig });
        const thumb = media.thumbnail(s.id, { id: ep.id, season: ep.season, number: ep.number, sig });
        const dto: EpisodeDto = {
          id: ep.id,
          seriesId: s.id,
          seriesName: name,
          season: ep.season,
          number: ep.number,
          title: em?.title ?? ep.title,
          hasTitle: !!em?.title || ep.hasFileTitle,
          ...(em?.originalTitle ? { originalTitle: em.originalTitle } : {}),
          ...(em?.description ? { description: em.description } : {}),
          ...(em?.airDate ? { airDate: em.airDate } : {}),
          fileName: ep.fileName,
          extension: ep.format.extension,
          mimeType: ep.format.mimeType,
          // «playable» = NovaPlay puede reproducirlo (directo o adaptado). Sin FFmpeg solo cuenta el formato nativo.
          playable: ep.sizeBytes > 0 && (ep.format.playable || this.media.tools !== null),
          available: ep.sizeBytes > 0,
          sizeBytes: ep.sizeBytes,
          streamUrl: `/api/stream/${ep.id}`,
          thumbnailUrl: thumb ? `/api/episodes/${ep.id}/thumbnail?v=${thumb.version}` : null,
          // Con el motor de reproducción no hay advertencia: se adapta automáticamente. Sin FFmpeg se mantiene el aviso de códec.
          media: info ? { ...info, playbackWarning: this.media.tools ? null : assessPlayback(info) } : null,
          previousEpisodeId: null,
          nextEpisodeId: null,
        };
        flat.push(dto);
        episodesById.set(ep.id, {
          dto,
          root: this.opts.mediaRoot,
          absPath: ep.absPath,
          thumb: thumb ? { path: thumb.path, root: this.opts.thumbnailsDir } : undefined,
        });
        let season = bySeason.get(ep.season);
        if (!season) {
          const sp = art.seasonPosters.get(ep.season);
          season = {
            id: seasonId(s.id, ep.season),
            seriesId: s.id,
            number: ep.season,
            name: seasonLabel(ep.season),
            episodeCount: 0,
            posterUrl: sp ? `/api/series/${s.id}/seasons/${ep.season}/poster?v=${sp.version}` : null,
            episodes: [],
          };
          bySeason.set(ep.season, season);
        }
        season.episodes.push(dto);
        season.episodeCount++;
      }
      flat.forEach((dto, i) => {
        dto.previousEpisodeId = flat[i - 1]?.id ?? null;
        dto.nextEpisodeId = flat[i + 1]?.id ?? null;
      });

      const seasons = [...bySeason.values()].sort((a, b) => a.number - b.number);
      // La versión (?v=) solo cambia si cambia el archivo: URLs estables y cacheables.
      const dto: SeriesDto = {
        id: s.id,
        name,
        description: s.metadata.description,
        year: s.metadata.year,
        genres: s.metadata.genres ?? [],
        originalTitle: s.metadata.originalTitle,
        alternativeTitles: s.metadata.alternativeTitles,
        language: s.metadata.language,
        studio: s.metadata.studio,
        contentRating: s.metadata.contentRating,
        contentType: s.metadata.contentType,
        artworkTitle: s.metadata.artworkTitle,
        resolutions: resolutionCounts(flat),
        status: s.metadata.status,
        seasonCount: seasons.length,
        episodeCount: flat.length,
        availableEpisodeCount: flat.filter((e) => e.available).length,
        addedAt: s.addedAt,
        posterUrl: art.poster ? `/api/series/${s.id}/poster?v=${art.poster.version}` : null,
        backdropUrl: art.backdrop ? `/api/series/${s.id}/backdrop?v=${art.backdrop.version}` : null,
        logoUrl: art.logo ? `/api/series/${s.id}/logo?v=${art.logo.version}` : null,
        hasCustomPoster: art.hasCustomPoster,
        hasCustomBackdrop: art.hasCustomBackdrop,
        artworkSource: art.source,
      };
      const seasonPosters = new Map<number, ServableFile>();
      for (const [n, r] of art.seasonPosters) seasonPosters.set(n, this.ref(r)!);
      seriesById.set(s.id, {
        dto,
        detail: { ...dto, seasons },
        images: { poster: this.ref(art.poster), backdrop: this.ref(art.backdrop), logo: this.ref(art.logo), seasonPosters },
      });
    }

    const migrations = loadMigrations(scanned, this.opts.reorgDir);
    return {
      series: [...seriesById.values()].map((e) => e.dto),
      seriesById,
      episodesById,
      movies: movies.sort((a, b) => a.title.localeCompare(b.title, 'es')),
      movieImages,
      aliases: effectiveAliases(migrations, new Set(episodesById.keys())),
      migrations,
      issues,
      issuesBySeries,
      scanned: new Map(scanned.map((x) => [x.id, x])),
      scannedAt: now,
    };
  }

  /** Reescanea la biblioteca. Llamadas concurrentes comparten el mismo escaneo. */
  refresh(): Promise<RefreshChanges> {
    if (this.inflight) return this.inflight;
    this.inflight = this.doRefresh().finally(() => {
      this.inflight = null;
      if (this.rerun) {
        this.rerun = false;
        void this.refresh().catch((err) => this.opts.log?.(`Error al escanear: ${(err as Error).message}`));
      }
    });
    return this.inflight;
  }

  /** Pide una republicación sin perderla si ya hay un escaneo en curso (que podría no ver lo último generado). */
  requestRefresh(): void {
    if (this.inflight) this.rerun = true;
    else void this.refresh().catch((err) => this.opts.log?.(`Error al escanear: ${(err as Error).message}`));
  }

  private async doRefresh(): Promise<RefreshChanges> {
    const scannedSeries = await scanLibrary(this.opts.mediaRoot, this.opts.metadataProvider, this.opts.artwork);
    const scannedMovies = this.opts.moviesRoot ? await scanMovies(this.opts.moviesRoot, this.opts.metadataProvider, this.opts.artwork) : [];
    const scanned = [...scannedSeries, ...scannedMovies];
    await this.opts.artwork.retainOnly(new Set(scanned.map((x) => x.id)));
    await this.opts.media.retainOnly(scanned);
    const next = this.buildSnapshot(scanned, Date.now());
    const prev = this.snapshot;

    const changes: RefreshChanges = { seriesAdded: [], seriesRemoved: [], episodesAdded: 0, episodesRemoved: 0 };
    for (const [id, e] of next.seriesById) if (!prev.seriesById.has(id)) changes.seriesAdded.push(e.dto.name);
    for (const [id, e] of prev.seriesById) if (!next.seriesById.has(id)) changes.seriesRemoved.push(e.dto.name);
    for (const id of next.episodesById.keys()) if (!prev.episodesById.has(id)) changes.episodesAdded++;
    for (const id of prev.episodesById.keys()) if (!next.episodesById.has(id)) changes.episodesRemoved++;

    this.snapshot = next; // intercambio atómico: las peticiones nunca ven un catálogo a medias
    if (prev.scannedAt !== null && (changes.episodesAdded || changes.episodesRemoved)) {
      this.opts.log?.(`Biblioteca actualizada: +${changes.episodesAdded} / -${changes.episodesRemoved} episodios`);
    }
    const key = (i: LibraryIssue) => `${i.kind}|${i.series}|${i.file}`;
    const known = new Set(prev.issues.map(key));
    for (const i of next.issues) if (!known.has(key(i))) this.opts.log?.(`⚠ ${i.series}${i.file ? ` / ${i.file}` : ''}: ${i.message}`);

    // Lo que falte (sondas, miniaturas, artwork) se procesa en segundo plano: no bloquea el catálogo.
    this.opts.media.schedule(scanned);
    return changes;
  }

  start(): void {
    const seconds = this.opts.scanIntervalSeconds;
    if (seconds <= 0 || this.timer) return;
    this.timer = setInterval(() => {
      this.refresh().catch((err) => this.opts.log?.(`Error al escanear: ${(err as Error).message}`));
    }, seconds * 1000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  getStats(): LibraryStats {
    const rel = path.relative(this.opts.projectRoot, this.opts.mediaRoot);
    const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    return {
      movieCount: this.snapshot.movies.length,
      seriesCount: this.snapshot.series.length,
      episodeCount: this.snapshot.episodesById.size - this.snapshot.movies.length,
      lastScanAt: this.snapshot.scannedAt,
      // Nunca se entrega la ruta absoluta: fuera del proyecto solo se indica el nombre de la carpeta.
      mediaRootHint: inside ? rel.split(path.sep).join('/') : path.basename(this.opts.mediaRoot),
      pendingJobs: this.opts.media.pending,
      ffmpegAvailable: this.opts.media.ffmpegAvailable,
      issueCount: this.snapshot.issues.length,
    };
  }

  listSeries(): SeriesDto[] {
    return this.snapshot.series;
  }

  /** Películas (orden alfabético). */
  listMovies(): MovieDto[] {
    return this.snapshot.movies;
  }

  getMovie(id: string): MovieDto | undefined {
    return this.snapshot.movies.find((m) => m.id === id);
  }

  /** Búsqueda local de películas: título, título original/alternativos, director, géneros y año. */
  searchMovies(query: string, limit = 20): MovieDto[] {
    const needle = foldText(query).trim();
    if (needle.length < 2) return [];
    const out: MovieDto[] = [];
    for (const m of this.snapshot.movies) {
      const hay = foldText([m.title, m.originalTitle, ...(m.alternativeTitles ?? []), m.director, m.studio, m.year, ...m.genres].filter(Boolean).join(' '));
      if (hay.includes(needle)) out.push(m);
      if (out.length >= limit) break;
    }
    return out;
  }

  getIssues(): LibraryIssue[] {
    return this.snapshot.issues;
  }

  getAliases(): Record<string, string> {
    return this.snapshot.aliases;
  }

  getMigrations(): Migration[] {
    return this.snapshot.migrations;
  }

  getSeries(id: string): SeriesDetailDto | undefined {
    return this.snapshot.seriesById.get(id)?.detail;
  }

  /**
   * Serie O película con la forma de detalle de serie (una temporada, un medio). Solo para administración
   * (editor de metadatos, Artwork Studio): el catálogo público nunca presenta una película como serie.
   */
  getContainer(id: string): SeriesDetailDto | undefined {
    const s = this.getSeries(id);
    if (s) return s;
    const m = this.getMovie(id);
    const ep = m ? this.snapshot.episodesById.get(m.mediaId)?.dto : undefined;
    if (!m || !ep) return undefined;
    const base: SeriesDto = {
      id: m.id, name: m.title, description: m.description, year: m.year, genres: m.genres, originalTitle: m.originalTitle, alternativeTitles: m.alternativeTitles,
      language: m.language, studio: m.studio, contentRating: m.contentRating, contentType: m.contentType, resolutions: { [m.resolution]: m.available ? 1 : 0 },
      seasonCount: 1, episodeCount: 1, availableEpisodeCount: m.available ? 1 : 0, addedAt: m.addedAt, posterUrl: m.posterUrl, backdropUrl: m.backdropUrl, logoUrl: m.logoUrl ?? null,
      hasCustomPoster: m.hasCustomPoster, hasCustomBackdrop: m.hasCustomBackdrop, artworkSource: m.artworkSource,
    };
    return { ...base, seasons: [{ id: seasonId(m.id, 1), seriesId: m.id, number: 1, name: 'Película', episodeCount: 1, posterUrl: null, episodes: [ep] }] };
  }

  getSeasons(seriesId: string): SeasonDto[] | undefined {
    return this.getSeries(seriesId)?.seasons.map(({ episodes: _e, ...season }) => season);
  }

  getSeasonEpisodes(seriesId: string, season: number): EpisodeDto[] | undefined {
    const s = this.getSeries(seriesId);
    if (!s) return undefined;
    return s.seasons.find((x) => x.number === season)?.episodes;
  }

  /** Acepta también IDs antiguos (basados en ruta) de episodios reorganizados. */
  private resolveId(id: string): string {
    return this.snapshot.aliases[id] ?? id;
  }

  /**
   * Búsqueda local de episodios: por título (también original) o por referencia (`S01E07`, `1x07`, `hunter 7`, `hunter temporada 2`).
   * Sin índices externos: recorre el catálogo en memoria y corta al llegar al límite.
   */
  searchEpisodes(query: string, limit = 30): EpisodeSearchHit[] {
    const hits = this.runEpisodeQuery(parseEpisodeQuery(query), limit);
    // Una referencia sin coincidencias (p. ej. «Evangelion 2» no es un episodio) se busca también como título.
    return hits.length || parseEpisodeQuery(query).kind === 'text' ? hits : this.runEpisodeQuery({ kind: 'text', needle: foldText(query).trim() }, limit);
  }

  private runEpisodeQuery(q: ReturnType<typeof parseEpisodeQuery>, limit: number): EpisodeSearchHit[] {
    if (q.kind === 'text' && q.needle.length < 2) return [];
    const seriesOk = (name: string) => q.kind === 'text' || q.series === '' || foldText(name).includes(q.series);
    const hits: EpisodeSearchHit[] = [];
    for (const { dto } of this.snapshot.episodesById.values()) {
      if (q.kind === 'text') {
        if (!dto.hasTitle || !foldText(`${dto.title} ${dto.originalTitle ?? ''}`).includes(q.needle)) continue;
      } else {
        if (!seriesOk(dto.seriesName)) continue;
        if (q.kind === 'episode' && (dto.number !== q.number || (q.season !== null && dto.season !== q.season))) continue;
        if (q.kind === 'season' && dto.season !== q.season) continue;
      }
      hits.push({
        episodeId: dto.id,
        seriesId: dto.seriesId,
        seriesName: dto.seriesName,
        season: dto.season,
        number: dto.number,
        title: dto.title,
        ...(dto.description ? { description: dto.description } : {}),
        thumbnailUrl: dto.thumbnailUrl,
      });
      if (hits.length >= limit) break;
    }
    // Referencias: por serie, temporada y número (orden natural); títulos: tal como salen.
    if (q.kind !== 'text') hits.sort((a, b) => a.seriesName.localeCompare(b.seriesName, 'es') || a.season - b.season || a.number - b.number);
    return hits;
  }

  getEpisode(id: string): EpisodeDto | undefined {
    return this.snapshot.episodesById.get(this.resolveId(id))?.dto;
  }

  /** Uso interno (streaming). La ruta absoluta nunca sale del backend. */
  resolveEpisodeFile(id: string): { episode: EpisodeDto; absPath: string; root: string } | undefined {
    const e = this.snapshot.episodesById.get(this.resolveId(id));
    return e ? { episode: e.dto, absPath: e.absPath, root: e.root } : undefined;
  }

  resolveThumbnail(episodeId: string): ServableFile | undefined {
    return this.snapshot.episodesById.get(this.resolveId(episodeId))?.thumb;
  }

  /** Uso interno: archivo + raíz permitida (MEDIA_ROOT para imágenes del usuario; data/ para las generadas). */
  resolveArtwork(seriesId: string, kind: 'poster' | 'backdrop' | 'logo'): ServableFile | undefined {
    return (this.snapshot.seriesById.get(seriesId)?.images ?? this.snapshot.movieImages.get(seriesId))?.[kind];
  }

  resolveSeasonPoster(seriesId: string, season: number): ServableFile | undefined {
    return this.snapshot.seriesById.get(seriesId)?.images.seasonPosters.get(season);
  }
}
