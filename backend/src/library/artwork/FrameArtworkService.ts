import path from 'node:path';
import sharp from 'sharp';
import { extractFrame } from '../../media/frames.js';
import type { MediaTools } from '../../media/tools.js';
import { createHash } from 'node:crypto';
import { composeBackdrop, composePoster, overlayPoster, posterBase } from './composer.js';
import { GENERATOR_VERSION, type ArtworkOrigin, type GeneratedMeta, type GeneratedStore } from './GeneratedStore.js';
import { applyCrop, buildPool, scoreFrame, analyzeSmart, spreadEpisodes, type Crop, type PoolEpisode, type SmartCandidate } from './smart.js';

export interface FrameSourceEpisode {
  absPath: string;
  season: number;
  number: number;
  /** Duración en segundos (ya probada); null si no se pudo obtener. */
  duration: number | null;
}

export interface FrameArtworkRequest {
  seriesId: string;
  name: string;
  episodes: FrameSourceEpisode[];
  want: { poster: boolean; backdrop: boolean; seasons: number[] };
  /** Regenera aunque ya exista (acción del administrador). Nunca pisa carátulas locales del usuario (eso lo decide `want`). */
  force?: { poster?: boolean; backdrop?: boolean; seasons?: boolean };
  origin?: 'auto' | 'admin-regenerated';
  onProgress?: (done: number, total: number) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const seasonFileName = (season: number) => `season-${pad(season)}.jpg`;
const ENGINE_VERSION = 2;

/** Reparte hasta `count` episodios de forma uniforme (primero, intermedios, último). */
const sampleEpisodes = spreadEpisodes;

/** Ventana temporal "segura": evita intro/créditos y el final de la historia (spoilers). */
export interface CandidateInfo {
  id: string;
  season: number;
  episode: number;
  seconds: number;
  scores: { overall: number; sharpness: number; contrast: number; composition: number };
  posterCrop: Crop;
  backdropCrop: Crop;
}

const POOL: { episodes: number; perEpisode: number; width: number; dupDistance: number } = { episodes: 10, perEpisode: 5, width: 960, dupDistance: 8 };
const toOrigin = (kind: ArtworkOrigin['kind'], c: Pick<SmartCandidate, 'season' | 'episode' | 'seconds'>): ArtworkOrigin => ({
  kind, at: Date.now(), source: { season: c.season, episode: c.episode, seconds: Math.round(c.seconds) },
});

/**
 * Genera poster/backdrop/posters de temporada con fotogramas REALES de los episodios locales (FFmpeg + sharp).
 * Motor 2: analiza decenas de fotogramas de varios episodios (nitidez, contraste, exposición, créditos, duplicados,
 * composición por saliencia) y recorta con ventanas evaluadas, sin cortar elementos relevantes. No es IA ni
 * artwork oficial: es una composición local a partir del propio vídeo.
 */
export class FrameArtworkService {
  constructor(
    private readonly store: GeneratedStore,
    private readonly tools: MediaTools,
    private readonly log: (msg: string) => void = () => undefined,
  ) {}

  private pool(eps: PoolEpisode[], opts: Partial<typeof POOL> & { onProgress?: (d: number, t: number) => void } = {}) {
    return buildPool(this.tools, eps, { ...POOL, ...opts, log: this.log });
  }

  /** Extrae de nuevo el fotograma elegido a mayor resolución para componer la imagen final. */
  private async hiRes(c: SmartCandidate): Promise<Buffer> {
    try {
      return await extractFrame(this.tools, c.absPath, c.seconds, 1920, 30_000);
    } catch {
      return c.frame;
    }
  }

  /** Devuelve true si se escribió algún archivo (para republicar el catálogo). */
  async generate(req: FrameArtworkRequest): Promise<boolean> {
    const { seriesId, name, episodes, want, force } = req;
    const prev = this.store.readMeta(seriesId);
    const fresh = prev && prev.version === GENERATOR_VERSION && prev.name === name;
    const meta: GeneratedMeta = {
      version: GENERATOR_VERSION, name, failed: fresh ? [...prev.failed] : [], engine: ENGINE_VERSION, origin: { ...(prev?.origin ?? {}) },
    };
    const pinned = (item: string) => meta.origin![item]?.kind === 'admin-selected' || meta.origin![item]?.kind === 'admin-restored' || meta.origin![item]?.kind === 'tmdb' || meta.origin![item]?.locked === true;
    let changed = false;

    const missing = async (item: string, file: string, forced?: boolean) => {
      if (forced) return true;
      if (pinned(item)) return false; // fijado por el administrador: nunca se rehace solo
      // Política de preservación (Fase 6): una imagen generada que existe NO se rehace por cambiar la versión del
      // generador, el título o añadir episodios; solo si falta o el administrador lo pide (`force`).
      return !meta.failed.includes(item) && !(await this.store.exists(file));
    };
    const todo = {
      poster: want.poster && (await missing('poster', this.store.file(seriesId, 'poster.jpg'), force?.poster)),
      backdrop: want.backdrop && (await missing('backdrop', this.store.file(seriesId, 'backdrop.jpg'), force?.backdrop)),
      seasons: [] as number[],
    };
    for (const s of want.seasons) if (await missing(`season-${pad(s)}`, this.store.file(seriesId, seasonFileName(s)), force?.seasons)) todo.seasons.push(s);
    if (!todo.poster && !todo.backdrop && todo.seasons.length === 0) return false;

    const kind = req.origin ?? 'auto';
    const fail = (item: string, err: unknown) => {
      if (!meta.failed.includes(item)) meta.failed.push(item);
      this.log(`No se pudo generar ${item} de "${name}": ${(err as Error).message}`);
    };
    const ok = (item: string) => {
      meta.failed = meta.failed.filter((f) => f !== item);
    };

    if (todo.poster || todo.backdrop) {
      try {
        const pool = await this.pool(episodes, { onProgress: req.onProgress });
        if (pool.length === 0) throw new Error('no se obtuvo ningún fotograma utilizable');
        const ranked = [...pool].sort((a, b) => b.final - a.final);
        if (process.env.HOMEFLIX_DEBUG_ART) for (const c of ranked.slice(0, 6)) this.log(`[art-debug] ${name} S${c.season}E${c.episode}@${Math.round(c.seconds)} final=${c.final.toFixed(3)} mean=${c.stats.mean.toFixed(0)} sd=${c.stats.stdev.toFixed(0)} sharp=${c.scores.sharpness.toFixed(2)} fine=${c.stats.fineRatio.toFixed(2)} comp=${c.scores.composition.toFixed(2)} expo=${c.scores.exposure.toFixed(2)} subj=${c.scores.subject.toFixed(2)} skin=${c.stats.skinFrac.toFixed(3)}`);
        const posterPick = todo.poster ? ranked[0]! : undefined;
        if (todo.poster && posterPick) {
          try {
            const frame = await this.hiRes(posterPick);
            const crop = posterPick.scores.posterCrop;
            const img = await composePoster(frame, name, undefined, crop);
            const prevFile = await this.store.archive(seriesId, 'poster', label(prev?.origin?.poster?.kind));
            await this.store.writeAtomic(this.store.file(seriesId, 'poster.jpg'), img);
            await this.store.writeAtomic(this.store.file(seriesId, 'poster-base.jpg'), await posterBase(frame, crop));
            meta.origin!.poster = stamp(toOrigin(kind, posterPick), img, prevFile);
            ok('poster');
            changed = true;
          } catch (e) {
            fail('poster', e);
          }
        }
        if (todo.backdrop) {
          try {
            const others = pool.length > 1 ? pool.filter((c) => c !== posterPick) : pool;
            // Backdrop: composición 16:9 + espacio libre a la izquierda para el título del hero.
            const pick = [...others].sort((a, b) => this.backdropRank(b) - this.backdropRank(a))[0]!;
            const frame = await this.hiRes(pick);
            const img = await composeBackdrop(frame, pick.scores.backdropCrop);
            const prevFile = await this.store.archive(seriesId, 'backdrop', label(prev?.origin?.backdrop?.kind));
            await this.store.writeAtomic(this.store.file(seriesId, 'backdrop.jpg'), img);
            meta.origin!.backdrop = stamp(toOrigin(kind, pick), img, prevFile);
            ok('backdrop');
            changed = true;
          } catch (e) {
            fail('backdrop', e);
          }
        }
      } catch (e) {
        if (todo.poster) fail('poster', e);
        if (todo.backdrop) fail('backdrop', e);
      }
    }

    for (const season of todo.seasons) {
      const item = `season-${pad(season)}`;
      try {
        const eps = episodes.filter((e) => e.season === season);
        const pool = await this.pool(eps, { episodes: 3, perEpisode: 4 });
        const pick = pool[0];
        if (!pick) throw new Error('sin fotogramas utilizables');
        const subtitle = season === 0 ? 'Especiales' : `Temporada ${season}`;
        const seasonImg = await composePoster(await this.hiRes(pick), name, subtitle, pick.scores.posterCrop);
        await this.store.writeAtomic(this.store.file(seriesId, seasonFileName(season)), seasonImg);
        meta.origin![item] = stamp(toOrigin(kind, pick), seasonImg, null);
        ok(item);
        changed = true;
      } catch (e) {
        fail(item, e);
      }
    }

    await this.store.writeMeta(seriesId, meta);
    return changed;
  }

  private backdropRank(c: SmartCandidate): number {
    // más información a la derecha que a la izquierda (el título del hero va a la izquierda) + composición 16:9
    const half = (from: number, to: number) => {
      let s = 0;
      for (let y = 0; y < 18; y++) for (let x = from; x < to; x++) s += c.stats.saliency[y * 32 + x]!;
      return s;
    };
    const left = half(0, 13);
    const right = half(16, 32);
    const bias = Math.max(-1, Math.min(1, (right - left) / Math.max(1, left + right)));
    const glare = c.stats.mean > 190 ? -0.3 : 0;
    return c.scores.backdropComposition * 0.45 + c.scores.sharpness * 0.25 + c.scores.contrast * 0.15 + c.representativeness * 0.1 + bias * 0.1 + glare;
  }

  /**
   * Genera candidatos para el Artwork Manager: los mejores fotogramas distintos (guardados a 1280 px) con sus puntuaciones
   * y recortes sugeridos. Sustituye los candidatos anteriores de la serie.
   */
  async candidates(seriesId: string, episodes: FrameSourceEpisode[], limit = 12, onProgress?: (d: number, t: number) => void): Promise<CandidateInfo[]> {
    const pool = await this.pool(episodes, { episodes: 12, perEpisode: 4, width: 1280, onProgress });
    const picked = pool.slice(0, limit);
    const dir = this.store.candidatesDir(seriesId);
    const { default: fs } = await import('node:fs/promises');
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
    const out: CandidateInfo[] = [];
    for (const [i, c] of picked.entries()) {
      const id = `c${pad(i + 1)}`;
      await fs.writeFile(path.join(dir, `${id}.jpg`), await sharp(c.frame).jpeg({ quality: 82, mozjpeg: true }).toBuffer());
      out.push({
        id, season: c.season, episode: c.episode, seconds: Math.round(c.seconds),
        scores: { overall: round(c.final), sharpness: round(c.scores.sharpness), contrast: round(c.scores.contrast), composition: round(c.scores.composition) },
        posterCrop: c.scores.posterCrop, backdropCrop: c.scores.backdropCrop,
      });
    }
    await this.store.writeAtomic(path.join(dir, 'candidates.json'), JSON.stringify({ at: Date.now(), items: out }));
    return out;
  }

  /**
   * Recompone el poster (degradados, barra violeta, título) a partir de `poster-base.jpg` SIN elegir otro fotograma.
   * Devuelve false si no hay base guardada (posters anteriores a la Fase 6: no se puede separar la composición).
   */
  async recompose(seriesId: string, name: string): Promise<boolean> {
    const baseFile = this.store.file(seriesId, 'poster-base.jpg');
    if (!(await this.store.exists(baseFile))) return false;
    const { default: fsp } = await import('node:fs/promises');
    const img = await overlayPoster(await fsp.readFile(baseFile), name);
    const meta = this.store.readMeta(seriesId);
    const prevFile = await this.store.archive(seriesId, 'poster', label(meta?.origin?.poster?.kind));
    await this.store.writeAtomic(this.store.file(seriesId, 'poster.jpg'), img);
    if (meta) {
      meta.name = name;
      meta.origin = { ...(meta.origin ?? {}), poster: stamp({ ...(meta.origin?.poster ?? { kind: 'auto' as const }), at: Date.now() }, img, prevFile) };
      await this.store.writeMeta(seriesId, meta);
    }
    return true;
  }

  /** Aplica un candidato elegido (poster o backdrop) con el recorte inteligente; archiva la versión previa y fija la elección. */
  async applyCandidate(seriesId: string, name: string, candidate: CandidateInfo, kind: 'poster' | 'backdrop', focusX?: number): Promise<void> {
    const { default: fs } = await import('node:fs/promises');
    const src = await fs.readFile(path.join(this.store.candidatesDir(seriesId), `${candidate.id}.jpg`));
    // focusX (0–1): centro horizontal elegido a mano para el recorte 2:3 (un fotograma 16:9 deja una ventana de 37,5 % de ancho).
    // La ventana excluye la franja inferior (subtítulos incrustados), igual que el recorte automático.
    const mh = 1 - SUBTITLE_BAND_FRAC;
    const mw = POSTER_W * mh;
    const manual: Crop | undefined = kind === 'poster' && focusX !== undefined ? { x: Math.min(1 - mw, Math.max(0, focusX - mw / 2)), y: 0, w: mw, h: mh } : undefined;
    const img = kind === 'poster' ? await composePoster(src, name, undefined, manual ?? candidate.posterCrop) : await composeBackdrop(src, candidate.backdropCrop);
    const prevFile = await this.store.archive(seriesId, kind, label(this.store.readMeta(seriesId)?.origin?.[kind]?.kind));
    await this.store.writeAtomic(this.store.file(seriesId, `${kind}.jpg`), img);
    if (kind === 'poster') await this.store.writeAtomic(this.store.file(seriesId, 'poster-base.jpg'), await posterBase(src, manual ?? candidate.posterCrop));
    const meta = this.store.readMeta(seriesId) ?? { version: GENERATOR_VERSION, name, failed: [] };
    meta.origin = { ...(meta.origin ?? {}), [kind]: stamp({ kind: 'admin-selected', at: Date.now(), source: { season: candidate.season, episode: candidate.episode, seconds: candidate.seconds } }, img, prevFile) };
    meta.failed = meta.failed.filter((f) => f !== kind);
    meta.engine = ENGINE_VERSION;
    await this.store.writeMeta(seriesId, meta);
  }
}

/** Ancho (fracción) de una ventana 2:3 a altura completa sobre un fotograma 16:9. */
const POSTER_W = (2 / 3) / (16 / 9);
const SUBTITLE_BAND_FRAC = 0.17;
/** Completa la procedencia con datos verificables en el momento de escribir la imagen. */
export function stamp(o: ArtworkOrigin, img: Buffer, previous: string | null): ArtworkOrigin {
  return { ...o, generator: GENERATOR_VERSION, sha256: createHash('sha256').update(img).digest('hex'), ...(previous ? { previous } : {}) };
}
const label = (k: string | undefined) => (k ?? 'auto').replace(/[^a-z]/g, '');
const round = (n: number) => Math.round(n * 1000) / 1000;
