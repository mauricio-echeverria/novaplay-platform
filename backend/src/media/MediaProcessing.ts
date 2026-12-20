import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { FrameArtworkService } from '../library/artwork/FrameArtworkService.js';
import type { GeneratedStore } from '../library/artwork/GeneratedStore.js';
import { GENERATOR_VERSION } from '../library/artwork/GeneratedStore.js';
import type { ResolvedArtwork } from '../library/artwork/ArtworkService.js';
import { ID_PATTERN } from '../library/ids.js';
import type { ScannedEpisode, ScannedSeries } from '../library/scanner.js';
import { analyzeFrame, extractFrame, isUsable } from './frames.js';
import { analyzeSmart, creditsLike, scoreFrame } from '../library/artwork/smart.js';
import type { JobDto } from '../contracts/admin.js';
import { JobQueue, type JobContext } from './JobQueue.js';
import { MediaCache } from './MediaCache.js';
import { probeFile, type MediaInfo } from './probe.js';
import type { MediaTools } from './tools.js';

const PROBE_VERSION = 1;
/** Subir al cambiar el algoritmo de miniaturas: se regeneran todas. */
const THUMB_VERSION = 1;
const THUMB_WIDTH = 640;
const THUMB_FRACTIONS = [0, 0.25, 0.5, 0.75, 1];

const pad = (n: number) => String(n).padStart(2, '0');
export const episodeSignature = (e: Pick<ScannedEpisode, 'sizeBytes' | 'mtimeMs'>) => `${e.sizeBytes}:${Math.floor(e.mtimeMs)}`;

export interface MediaProcessingOptions {
  /** null = FFmpeg/FFprobe no disponibles: todo se omite sin error. */
  tools: MediaTools | null;
  thumbnailsDir: string;
  cacheDir: string;
  artworkStore: GeneratedStore;
  concurrency?: number;
  log?: (msg: string) => void;
  /** Resuelve el nombre de una serie (para el monitor de trabajos). */
  nameOf?: (seriesId: string) => string | null;
  onJobState?: (job: JobDto) => void;
}

/** Ruta relativa de una miniatura dentro de data/thumbnails/<seriesId>/. */
const thumbnailRelPath = (season: number, number: number) => path.join(`season-${pad(season)}`, `S${pad(season)}E${pad(number)}.jpg`);

/** Instantes candidatos: ventana "segura" (sin intro/créditos ni final) con un pequeño desfase por episodio. */
export function thumbnailTimes(duration: number, episodeNumber: number): number[] {
  const lo = Math.max(duration * 0.12, Math.min(45, duration * 0.3));
  const hi = Math.max(lo + 1, duration * 0.55);
  const jitter = ((episodeNumber * 37) % 11) / 100; // 0–0.10: episodios distintos no eligen el mismo punto
  return THUMB_FRACTIONS.map((f) => lo + (hi - lo) * Math.min(1, f * 0.9 + jitter));
}

/**
 * Trabajos multimedia en segundo plano (cola con concurrencia limitada): FFprobe, miniaturas y artwork
 * generado desde fotogramas. Nunca bloquea el arranque, el catálogo ni el streaming; sus errores se aíslan.
 */
export class MediaProcessing {
  private readonly cache: MediaCache;
  private readonly queue: JobQueue;
  private readonly frameArt: FrameArtworkService | null;
  private changed = false;
  private onChanged: () => void = () => undefined;
  private warned = false;
  private playbackActive: () => boolean = () => false;
  private nameResolver: ((seriesId: string) => string | null) | null = null;

  constructor(private readonly opts: MediaProcessingOptions) {
    this.cache = new MediaCache(opts.cacheDir);
    const base = Math.max(1, opts.concurrency ?? 2);
    this.queue = new JobQueue({
      // Con reproducciones activas el procesamiento pesado cede: 1 trabajo a la vez y solo sondas/tareas del administrador.
      concurrency: () => (this.playbackActive() ? 1 : base),
      gate: (priority) => priority < 1 || !this.playbackActive(),
      onError: (key, err) => opts.log?.(`Trabajo multimedia fallido (${key}): ${err.message}`),
      onDrain: () => {
        void this.cache.flush();
        if (this.changed) {
          this.changed = false;
          this.onChanged(); // republica el catálogo con lo recién generado
        }
      },
      onState: (j) => opts.onJobState?.(j),
      nameOf: (id) => (this.nameResolver ?? opts.nameOf)?.(id) ?? null,
    });
    this.frameArt = opts.tools ? new FrameArtworkService(opts.artworkStore, opts.tools, opts.log) : null;
  }

  setOnChanged(fn: () => void): void {
    this.onChanged = fn;
  }
  /** Permite priorizar el streaming: mientras `fn()` sea true, miniaturas y carátulas esperan. */
  setPlaybackProbe(fn: () => boolean): void {
    this.playbackActive = fn;
  }
  setNameResolver(fn: (seriesId: string) => string | null): void {
    this.nameResolver = fn;
  }
  get jobs(): JobQueue {
    return this.queue;
  }
  get tools(): MediaTools | null {
    return this.opts.tools;
  }
  get artworkGenerator(): FrameArtworkService | null {
    return this.frameArt;
  }
  get ffmpegAvailable(): boolean {
    return this.opts.tools !== null;
  }
  get pending(): number {
    return this.queue.pending;
  }
  idle(): Promise<void> {
    return this.queue.idle();
  }
  flush(): Promise<void> {
    return this.cache.flush();
  }

  // ── Lectura (síncrona; usada al construir el catálogo) ───────────────────────
  getInfo(seriesId: string, ep: { id: string; sig: string }): MediaInfo | null {
    return this.cache.peek(seriesId, ep.id, ep.sig)?.probe ?? null;
  }

  thumbnail(seriesId: string, ep: { id: string; season: number; number: number; sig: string }): { path: string; version: string } | null {
    const e = this.cache.peek(seriesId, ep.id, ep.sig);
    if (!e || e.thumbVersion !== THUMB_VERSION) return null;
    const file = path.join(this.opts.thumbnailsDir, seriesId, thumbnailRelPath(ep.season, ep.number));
    return fsSync.existsSync(file) ? { path: file, version: (e.thumbAt ?? 0).toString(36) } : null;
  }

  // ── Planificación ────────────────────────────────────────────────────────────
  /** Encola lo que falte (sondas, miniaturas, artwork). Idempotente: lo ya hecho no se repite. */
  schedule(series: ScannedSeries[]): void {
    if (!this.opts.tools) {
      if (!this.warned) {
        this.warned = true;
        this.opts.log?.('FFmpeg/FFprobe no encontrados: no habrá miniaturas, metadatos técnicos ni carátulas desde fotogramas. Instálalos con: brew install ffmpeg');
      }
      return;
    }
    for (const s of series) {
      for (const ep of s.episodes) {
        // Archivo vacío (0 bytes, copia incompleta): ni sonda, ni miniatura, ni reintentos. El Monitor de Integridad lo registra
        // como «empty»; al reemplazarlo por uno válido cambia la firma (tamaño:mtime) y se procesa solo en el siguiente escaneo.
        if (ep.sizeBytes === 0) continue;
        const sig = episodeSignature(ep);
        const e = this.cache.entry(s.id, ep.id, sig);
        if (!e.probe && !e.probeFailed) this.queue.add(`probe:${ep.id}`, 0, () => this.probeJob(s.id, ep, sig), { type: 'probe', seriesId: s.id, label: `FFprobe S${pad(ep.season)}E${pad(ep.number)}` });
        if (e.thumbFailed && e.thumbVersion !== THUMB_VERSION) delete e.thumbFailed; // nuevo algoritmo: se reintenta
        // Un fallo guardado (p. ej. el archivo se estaba moviendo durante el escaneo) se reintenta UNA vez por arranque del servidor.
        if (e.thumbFailed && !this.thumbRetried.has(ep.id)) { this.thumbRetried.add(ep.id); delete e.thumbFailed; }
        if (!e.thumbFailed && !this.thumbnail(s.id, { id: ep.id, season: ep.season, number: ep.number, sig })) {
          this.queue.add(`thumb:${ep.id}`, 1, (ctx) => this.thumbJob(s.id, ep, sig, ctx), { type: 'thumbnail', seriesId: s.id, label: `Miniatura S${pad(ep.season)}E${pad(ep.number)}` });
        }
      }
      // Sin ningún vídeo con contenido no hay fotogramas de los que sacar carátulas.
      if (s.episodes.some((ep) => ep.sizeBytes > 0) && this.needsFrameArt(s)) this.queue.add(`art:${s.id}`, 2, (ctx) => this.artJob(s, ctx), { type: 'artwork', seriesId: s.id, label: 'Carátulas desde fotogramas' });
    }
  }

  private needsFrameArt(s: ScannedSeries): boolean {
    const a: ResolvedArtwork = s.artwork;
    const meta = this.opts.artworkStore.readMeta(s.id);
    const fresh = meta && meta.version === GENERATOR_VERSION && meta.name === (s.metadata.title ?? s.folderName);
    const failed = new Set(fresh ? meta.failed : []);
    // Fase 6: un generador nuevo o un título cambiado NO invalidan lo ya generado (ver FrameArtworkService.generate).
    if (a.want.poster && !a.poster?.path.endsWith('.jpg') && !failed.has('poster')) return true;
    if (a.want.backdrop && !a.backdrop && !failed.has('backdrop')) return true;
    return a.want.seasons.some((n) => !a.seasonPosters.has(n) && !failed.has(`season-${pad(n)}`));
  }

  // ── Trabajos ─────────────────────────────────────────────────────────────────
  private async ensureProbe(seriesId: string, ep: ScannedEpisode, sig: string): Promise<MediaInfo> {
    const e = this.cache.entry(seriesId, ep.id, sig);
    if (e.probe) return e.probe;
    const info = await probeFile(this.opts.tools!, ep.absPath);
    e.probe = info;
    e.probeVersion = PROBE_VERSION;
    delete e.probeFailed;
    this.cache.touch(seriesId);
    this.changed = true;
    return info;
  }

  private async probeJob(seriesId: string, ep: ScannedEpisode, sig: string): Promise<void> {
    try {
      await this.ensureProbe(seriesId, ep, sig);
    } catch (err) {
      const e = this.cache.entry(seriesId, ep.id, sig);
      e.probeFailed = true; // no se reintenta hasta que cambie el archivo
      this.cache.touch(seriesId);
      throw err;
    }
  }

  private async thumbJob(seriesId: string, ep: ScannedEpisode, sig: string, ctx?: JobContext): Promise<void> {
    const tools = this.opts.tools!;
    try {
      const info = await this.ensureProbe(seriesId, ep, sig);
      const duration = info.durationSeconds;
      if (!duration || duration < 2) throw new Error('duración desconocida');
      let best: { frame: Buffer; score: number; usable: boolean } | null = null;
      const times = thumbnailTimes(duration, ep.number);
      for (const [ti, t] of times.entries()) {
        ctx?.setProgress(ti, times.length);
        try {
          const frame = await extractFrame(tools, ep.absPath, t, THUMB_WIDTH);
          const st = await analyzeFrame(frame);
          // Las miniaturas se eligen con el mismo criterio que las carátulas: nitidez, contraste y sin créditos.
          const smart = await analyzeSmart(frame);
          const usable = isUsable(st) && !creditsLike(smart);
          const sc = scoreFrame(smart);
          const score = sc.sharpness * 40 + sc.contrast * 30 + sc.exposure * 15 + st.detail * 0.2;
          if (!best || (usable && !best.usable) || (usable === best.usable && score > best.score)) best = { frame, score, usable };
        } catch {
          /* siguiente candidato */
        }
      }
      if (!best) throw new Error('no se pudo extraer ningún fotograma');
      const out = await sharp(best.frame).resize({ width: THUMB_WIDTH, withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
      const file = path.join(this.opts.thumbnailsDir, seriesId, thumbnailRelPath(ep.season, ep.number));
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, out);
      await fs.rename(tmp, file);
      const e = this.cache.entry(seriesId, ep.id, sig);
      e.thumbVersion = THUMB_VERSION;
      e.thumbAt = Date.now();
      delete e.thumbFailed;
      this.cache.touch(seriesId);
      this.changed = true;
    } catch (err) {
      const e = this.cache.entry(seriesId, ep.id, sig);
      e.thumbFailed = true;
      e.thumbVersion = THUMB_VERSION;
      this.cache.touch(seriesId);
      throw err;
    }
  }

  private async artJob(s: ScannedSeries, ctx?: JobContext, force?: { poster?: boolean; backdrop?: boolean; seasons?: boolean }): Promise<void> {
    if (!this.frameArt) return;
    // Para elegir instantes hace falta la duración: se sondean solo los episodios que se van a usar.
    const episodes = [];
    for (const ep of s.episodes) {
      const sig = episodeSignature(ep);
      let info = this.cache.peek(s.id, ep.id, sig)?.probe;
      if (!info) {
        try {
          info = await this.ensureProbe(s.id, ep, sig);
        } catch {
          info = undefined;
        }
      }
      episodes.push({ absPath: ep.absPath, season: ep.season, number: ep.number, duration: info?.durationSeconds ?? null });
      if (episodes.length >= 400) break;
    }
    const wrote = await this.frameArt.generate({
      seriesId: s.id, name: s.metadata.artworkTitle ?? s.metadata.title ?? s.folderName, episodes, want: s.artwork.want, force, origin: force ? 'admin-regenerated' : 'auto',
      onProgress: (d, t) => ctx?.setProgress(d, t),
    });
    if (wrote) this.changed = true;
  }

  // ── Acciones del administrador (prioridad interactiva: no esperan al streaming) ─────────
  /** Regenera poster/backdrop/temporadas con el motor inteligente. Lo local del usuario nunca se toca (`want` lo excluye). */
  regenerateArtwork(s: ScannedSeries, force: { poster?: boolean; backdrop?: boolean; seasons?: boolean }): boolean {
    if (!this.frameArt) return false;
    return this.queue.add(`art-regen:${s.id}`, -1, (ctx) => this.artJob(s, ctx, force), { type: 'artwork-regenerate', seriesId: s.id, label: 'Regenerar carátulas' }, true);
  }

  private readonly thumbRetried = new Set<string>();

  /** Vuelve a calcular las miniaturas de una serie con el algoritmo actual. */
  regenerateThumbnails(s: ScannedSeries): number {
    if (!this.opts.tools) return 0;
    let n = 0;
    for (const ep of s.episodes) {
      const sig = episodeSignature(ep);
      const e = this.cache.entry(s.id, ep.id, sig);
      delete e.thumbFailed;
      delete e.thumbVersion;
      delete e.thumbAt;
      this.cache.touch(s.id);
      if (this.queue.add(`thumb:${ep.id}`, 1, (ctx) => this.thumbJob(s.id, ep, sig, ctx), { type: 'thumbnail', seriesId: s.id, label: `Miniatura S${pad(ep.season)}E${pad(ep.number)}` })) n++;
    }
    return n;
  }

  /** Tarea manual de candidatos para el Artwork Manager. */
  buildCandidates(s: ScannedSeries): boolean {
    const gen = this.frameArt;
    if (!gen) return false;
    return this.queue.add(
      `art-cand:${s.id}`, -1,
      async (ctx) => {
        const episodes = [];
        for (const ep of s.episodes) {
          const sig = episodeSignature(ep);
          let info = this.cache.peek(s.id, ep.id, sig)?.probe;
          if (!info) info = await this.ensureProbe(s.id, ep, sig).catch(() => undefined);
          episodes.push({ absPath: ep.absPath, season: ep.season, number: ep.number, duration: info?.durationSeconds ?? null });
        }
        await gen.candidates(s.id, episodes, 12, (d, t) => ctx.setProgress(d, t));
      },
      { type: 'artwork-candidates', seriesId: s.id, label: 'Buscar fotogramas candidatos' },
      true,
    );
  }

  // ── Limpieza ─────────────────────────────────────────────────────────────────
  /** Elimina miniaturas y caché de series/episodios que ya no existen (solo dentro de data/). */
  async retainOnly(series: ScannedSeries[]): Promise<void> {
    const current = new Map<string, Set<string>>(series.map((s) => [s.id, new Set(s.episodes.map((e) => e.id))]));
    this.cache.retain(current);
    try {
      for (const name of await fs.readdir(this.opts.thumbnailsDir)) {
        if (ID_PATTERN.test(name) && !current.has(name)) await fs.rm(path.join(this.opts.thumbnailsDir, name), { recursive: true, force: true });
      }
    } catch {
      /* aún no existe */
    }
    for (const s of series) {
      const keep = new Set(s.episodes.map((e) => thumbnailRelPath(e.season, e.number)));
      const base = path.join(this.opts.thumbnailsDir, s.id);
      try {
        for (const seasonDir of await fs.readdir(base)) {
          const sd = path.join(base, seasonDir);
          for (const f of await fs.readdir(sd)) {
            if (f.endsWith('.jpg') && !keep.has(path.join(seasonDir, f))) await fs.rm(path.join(sd, f), { force: true });
          }
        }
      } catch {
        /* sin miniaturas todavía */
      }
    }
  }
}
