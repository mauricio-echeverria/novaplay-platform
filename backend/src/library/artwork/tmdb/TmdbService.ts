import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { HttpError } from '../../../errors.js';
import { ID_PATTERN } from '../../ids.js';
import type { LibraryService } from '../../library.service.js';
import { seasonFileName } from '../FrameArtworkService.js';
import { GENERATOR_VERSION, type ArtworkOrigin, type ArtworkProvider } from '../GeneratedStore.js';
import { TmdbClient, TmdbError, type TmdbImage, type TmdbImages, type TmdbMedia } from './TmdbClient.js';
import { judge, scoreHit, type MatchQuery, type MatchVerdict, type ScoredHit } from './matching.js';

export type TmdbKind = 'poster' | 'backdrop' | 'logo';
const TMDB_LANGS = ['es', 'en', 'ja', 'null'] as const;

export interface StoredMatch {
  tmdbId: number;
  mediaType: TmdbMedia;
  title: string;
  year: number | null;
  by: 'manual' | 'auto';
  at: number;
}

export interface ImageCandidate {
  kind: TmdbKind;
  filePath: string;
  width: number;
  height: number;
  language: string | null;
  voteAverage: number;
  voteCount: number;
  /** Miniatura servida por NUESTRO servidor (el navegador nunca habla con TMDB). */
  previewUrl: string;
  /** Sin texto ni idioma: el mejor tipo de backdrop/poster para no duplicar títulos. */
  textless: boolean;
}

export interface BulkItem {
  id: string;
  name: string;
  mediaType: TmdbMedia;
  verdict: MatchVerdict | 'matched' | 'error';
  match: { tmdbId: number; title: string; year: number | null; score: number | null; by: 'stored' | 'auto' } | null;
  alternatives: Array<{ tmdbId: number; title: string; year: number | null; score: number }>;
  plan: Partial<Record<TmdbKind, ImageCandidate>>;
  /** Elementos que NO se tocarán y por qué (bloqueada, aprobada manualmente…). */
  skipped: Partial<Record<TmdbKind, string>>;
  state: 'pending' | 'ready' | 'applied' | 'skipped' | 'failed';
  note?: string;
}

export interface BulkState {
  id: string;
  phase: 'idle' | 'previewing' | 'ready' | 'applying' | 'done';
  language: string;
  total: number;
  done: number;
  startedAt: number;
  items: BulkItem[];
}

const RATIO = { poster: [0.6, 0.72], backdrop: [1.7, 1.85] } as const;
const MIN_W = { poster: 500, backdrop: 1280, logo: 200 } as const;
const MAX_BYTES = 25 * 1024 * 1024;

const langKey = (l: string | null) => l ?? 'null';

/** Integración de TMDB con el sistema de carátulas. Todo se guarda bajo data/; media/ nunca se toca. */
export class TmdbService {
  private matches: Record<string, StoredMatch> = {};
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();
  private bulk: BulkState = { id: '', phase: 'idle', language: 'es', total: 0, done: 0, startedAt: 0, items: [] };
  private bulkRun = 0;

  constructor(
    private readonly library: LibraryService,
    readonly client: TmdbClient,
    private readonly dir: string,
    private readonly log: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void = () => undefined,
  ) {}

  private get store() {
    return this.library.artwork.store;
  }

  status() {
    return { configured: this.client.configured, provider: 'tmdb' as const, requests: this.client.requests, languages: [...TMDB_LANGS] };
  }

  // ── coincidencias persistidas ────────────────────────────────────────────────
  private async load(): Promise<void> {
    if (this.loaded) return;
    try {
      this.matches = JSON.parse(await fs.readFile(path.join(this.dir, 'matches.json'), 'utf8')) as Record<string, StoredMatch>;
    } catch {
      this.matches = {};
    }
    this.loaded = true;
  }

  private persistMatches(): Promise<void> {
    this.writeChain = this.writeChain.then(() => this.store.writeAtomic(path.join(this.dir, 'matches.json'), JSON.stringify(this.matches, null, 1))).catch(() => undefined);
    return this.writeChain;
  }

  async getMatch(id: string): Promise<StoredMatch | null> {
    await this.load();
    return this.matches[id] ?? null;
  }

  async setMatch(id: string, tmdbId: number, mediaType: TmdbMedia, by: 'manual' | 'auto'): Promise<StoredMatch> {
    this.container(id);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'INVALID_INPUT', 'tmdbId inválido.');
    const d = await this.guard(() => this.client.details(mediaType, tmdbId, 'en-US'));
    await this.load();
    const m: StoredMatch = { tmdbId, mediaType, title: d.title || d.originalTitle, year: d.year, by, at: Date.now() };
    this.matches[id] = m;
    await this.persistMatches();
    return m;
  }

  async clearMatch(id: string): Promise<void> {
    await this.load();
    delete this.matches[id];
    await this.persistMatches();
  }

  // ── datos de la obra ─────────────────────────────────────────────────────────
  private container(id: string) {
    if (!ID_PATTERN.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador inválido.');
    const dto = this.library.getContainer(id);
    if (!dto) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie o película no encontrada.');
    return dto;
  }

  private mediaOf(id: string): TmdbMedia {
    return this.library.getMovie(id) ? 'movie' : 'tv';
  }

  private query(id: string): MatchQuery {
    const dto = this.container(id);
    const folder = this.library.getScanned(id)?.folderName;
    const names = [dto.originalTitle, dto.name, ...(dto.alternativeTitles ?? []), folder].filter((n): n is string => !!n);
    return { names: [...new Set(names)], ...(dto.year ? { year: dto.year } : {}) };
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.client.configured) throw new HttpError(503, 'TMDB_NOT_CONFIGURED', 'TMDB no está configurado: define TMDB_READ_ACCESS_TOKEN en el servidor.');
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TmdbError) throw new HttpError(err.status === 404 ? 404 : err.status === 400 || err.status === 413 ? err.status : 502, `TMDB_${err.status}`, err.message);
      throw err;
    }
  }

  // ── búsqueda ────────────────────────────────────────────────────────────────
  async search(id: string, opts: { query?: string; year?: number; mediaType?: TmdbMedia } = {}): Promise<{
    mediaType: TmdbMedia; verdict: MatchVerdict; current: StoredMatch | null; query: string[]; results: ScoredHit[];
  }> {
    const q = this.query(id);
    const mediaType = opts.mediaType ?? this.mediaOf(id);
    const names = opts.query?.trim() ? [opts.query.trim()] : q.names.slice(0, 4);
    const year = opts.query ? opts.year : opts.year ?? q.year;
    const mq: MatchQuery = { names: opts.query?.trim() ? [...new Set([opts.query.trim(), ...q.names])] : q.names, ...(year ? { year } : {}) };
    const byId = new Map<number, ScoredHit>();
    await this.guard(async () => {
      for (const name of names) {
        // Con año y sin año: un año erróneo en metadata.json no debe ocultar la obra correcta.
        for (const y of year ? [year, undefined] : [undefined]) {
          for (const h of await this.client.search(mediaType, name, y, 'en-US')) if (!byId.has(h.id)) byId.set(h.id, scoreHit(h, mq));
        }
        if ([...byId.values()].some((h) => h.score >= 85)) break;
      }
      // Títulos alternativos de los mejores: recupera nombres japoneses/españoles que la búsqueda no encontró.
      const top = [...byId.values()].sort((a, b) => b.score - a.score).slice(0, 3);
      for (const h of top) {
        if (h.score >= 85) continue;
        try {
          const d = await this.client.details(mediaType, h.id, 'en-US');
          byId.set(h.id, { ...scoreHit(h, mq, d.alternativeTitles) });
        } catch { /* mejor esfuerzo */ }
      }
    });
    const results = [...byId.values()].sort((a, b) => b.score - a.score).slice(0, 12);
    return { mediaType, verdict: judge(results, mq).verdict, current: await this.getMatch(id), query: names, results };
  }

  // ── imágenes candidatas ──────────────────────────────────────────────────────
  private toCandidates(id: string, kind: TmdbKind, list: TmdbImage[]): ImageCandidate[] {
    const ok = list.filter((i) => {
      if (kind === 'logo') return i.width >= MIN_W.logo && i.filePath.endsWith('.png');
      const [lo, hi] = RATIO[kind];
      return i.aspectRatio >= lo && i.aspectRatio <= hi && i.width >= MIN_W[kind];
    });
    return ok.map((i) => ({
      kind, filePath: i.filePath, width: i.width, height: i.height, language: i.language, voteAverage: i.voteAverage, voteCount: i.voteCount,
      previewUrl: `/api/admin/artwork/${id}/tmdb/preview?kind=${kind}&path=${encodeURIComponent(i.filePath)}`, textless: i.language === null,
    }));
  }

  async images(id: string): Promise<{ match: StoredMatch; posters: ImageCandidate[]; backdrops: ImageCandidate[]; logos: ImageCandidate[] }> {
    const match = await this.getMatch(id);
    if (!match) throw new HttpError(409, 'NO_MATCH', 'Confirma primero la coincidencia con TMDB.');
    const imgs: TmdbImages = await this.guard(() => this.client.images(match.mediaType, match.tmdbId));
    return { match, posters: this.toCandidates(id, 'poster', imgs.posters), backdrops: this.toCandidates(id, 'backdrop', imgs.backdrops), logos: this.toCandidates(id, 'logo', imgs.logos) };
  }

  /** Mejor imagen según el orden de idiomas pedido; a igualdad, votos y resolución. */
  static pick(list: ImageCandidate[], order: string[]): ImageCandidate | undefined {
    const rank = (c: ImageCandidate) => {
      const i = order.indexOf(langKey(c.language));
      return i === -1 ? 99 : i;
    };
    return [...list].sort((a, b) => rank(a) - rank(b) || b.voteAverage - a.voteAverage || b.width - a.width)[0];
  }

  /** Posters de temporada de TMDB, solo si el número de temporadas coincide (si no, no se arriesga un mapeo erróneo). */
  async seasonCandidates(id: string): Promise<Array<{ season: number; filePath: string; previewUrl: string; current: boolean }>> {
    const dto = this.container(id);
    const match = await this.getMatch(id);
    if (!match || match.mediaType !== 'tv') return [];
    const mine = dto.seasons.filter((s) => s.number > 0).map((s) => s.number);
    if (mine.length < 2) return [];
    const theirs = (await this.guard(() => this.client.seasonPosters(match.tmdbId))).filter((s) => s.season > 0);
    if (theirs.length !== mine.length) return [];
    return theirs
      .filter((s) => s.posterPath && mine.includes(s.season))
      .map((s) => ({
        season: s.season, filePath: s.posterPath!, previewUrl: `/api/admin/artwork/${id}/tmdb/preview?kind=poster&path=${encodeURIComponent(s.posterPath!)}`,
        current: this.origin(id, `season-${String(s.season).padStart(2, '0')}`)?.kind === 'tmdb',
      }));
  }

  // ── miniaturas (proxy con caché en disco) ────────────────────────────────────
  async preview(filePath: string, kind: TmdbKind): Promise<Buffer> {
    const size = kind === 'backdrop' ? 'w780' : kind === 'logo' ? 'w300' : 'w342';
    const name = `${size}${filePath.replace(/\//g, '-')}`;
    const cached = path.join(this.dir, 'preview', name);
    try {
      return await fs.readFile(cached);
    } catch { /* no está en caché */ }
    const buf = await this.guard(() => this.client.download(size, filePath));
    await this.store.writeAtomic(cached, buf);
    return buf;
  }

  // ── protección de lo que ya existe ───────────────────────────────────────────
  private origin(id: string, item: string): ArtworkOrigin | undefined {
    return this.store.readMeta(id)?.origin?.[item];
  }

  /** Motivo por el que NO se debe reemplazar sin confirmación, o null. */
  protection(id: string, kind: TmdbKind): string | null {
    const o = this.origin(id, kind);
    if (o?.locked) return 'Bloqueada por el administrador';
    if (o && o.kind !== 'tmdb' && o.approved && o.kind !== 'auto') return 'Aprobada manualmente';
    return null;
  }

  // ── descarga y aplicación ────────────────────────────────────────────────────
  private async validate(kind: TmdbKind, buf: Buffer): Promise<{ data: Buffer; width: number; height: number; ext: 'jpg' | 'png' }> {
    if (buf.length === 0 || buf.length > MAX_BYTES) throw new HttpError(422, 'IMAGE_INVALID', 'La imagen descargada está vacía o es demasiado grande.');
    let meta;
    try {
      meta = await sharp(buf, { failOn: 'error' }).metadata();
    } catch {
      throw new HttpError(422, 'IMAGE_INVALID', 'La descarga no es una imagen válida.');
    }
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '') || !w || !h) throw new HttpError(422, 'IMAGE_INVALID', 'Formato de imagen no admitido.');
    if (kind === 'logo') {
      if (meta.format !== 'png' || !meta.hasAlpha) throw new HttpError(422, 'IMAGE_INVALID', 'El logo debe ser un PNG con transparencia.');
      if (w < MIN_W.logo) throw new HttpError(422, 'IMAGE_INVALID', `Logo demasiado pequeño (${w}×${h}).`);
      return { data: buf, width: w, height: h, ext: 'png' };
    }
    const ratio = w / h;
    const [lo, hi] = RATIO[kind];
    if (ratio < lo || ratio > hi) throw new HttpError(422, 'IMAGE_INVALID', `Proporción ${ratio.toFixed(2)} fuera de lo esperado para ${kind}.`);
    if (w < MIN_W[kind]) throw new HttpError(422, 'IMAGE_INVALID', `Resolución insuficiente (${w}×${h}).`);
    const st = await sharp(buf).stats();
    if (st.channels.every((c) => c.stdev < 4)) throw new HttpError(422, 'IMAGE_INVALID', 'La imagen es prácticamente uniforme (vacía).');
    // Tope: 2000×3000 para posters y 3840 de ancho para backdrops (suficiente para 4K); JPEG de alta calidad.
    const max = kind === 'poster' ? { width: 2000, height: 3000 } : { width: 3840, height: 2160 };
    const data = await sharp(buf).rotate().resize({ ...max, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    const out = await sharp(data).metadata();
    return { data, width: out.width ?? w, height: out.height ?? h, ext: 'jpg' };
  }

  async apply(id: string, req: { kind: TmdbKind; filePath: string; language: string | null; force?: boolean; season?: number }): Promise<{ width: number; height: number; sha256: string; bytes: number }> {
    const dto = this.container(id);
    const match = await this.getMatch(id);
    if (!match) throw new HttpError(409, 'NO_MATCH', 'Confirma primero la coincidencia con TMDB.');
    const item = req.season ? `season-${String(req.season).padStart(2, '0')}` : req.kind;
    const reason = req.season ? null : this.protection(id, req.kind);
    if (reason && !req.force) throw new HttpError(409, 'ARTWORK_PROTECTED', `${reason}: confirma explícitamente para reemplazarla.`);

    const size = req.kind === 'logo' ? 'original' : req.kind === 'backdrop' ? 'original' : 'original';
    const raw = await this.guard(() => this.client.download(size, req.filePath));
    const v = await this.validate(req.kind, raw);

    const store = this.store;
    const file = req.season ? seasonFileName(req.season) : req.kind === 'logo' ? 'logo.png' : `${req.kind}.jpg`;
    let prevFile: string | null = null;
    if (!req.season && req.kind !== 'logo') {
      const prevKind = (this.origin(id, req.kind)?.kind ?? 'auto').replace(/[^a-z]/g, '');
      prevFile = await store.archive(id, req.kind, prevKind);
    }
    await store.writeAtomic(store.file(id, file), v.data);
    const sha256 = createHash('sha256').update(v.data).digest('hex');
    const provider: ArtworkProvider = {
      name: 'tmdb', tmdbId: match.tmdbId, mediaType: match.mediaType, filePath: req.filePath, language: req.language,
      width: v.width, height: v.height, downloadedAt: Date.now(),
    };
    const meta = store.readMeta(id) ?? { version: GENERATOR_VERSION, name: dto.artworkTitle ?? dto.name, failed: [] };
    meta.origin = { ...(meta.origin ?? {}), [item]: { kind: 'tmdb', at: Date.now(), sha256, approved: true, provider, ...(prevFile ? { previous: prevFile } : {}) } };
    meta.failed = meta.failed.filter((f) => f !== item);
    await store.writeMeta(id, meta);
    this.library.requestRefresh();
    this.log('info', `Imagen TMDB aplicada: ${dto.name} (${item})`, { id, tmdbId: match.tmdbId, language: req.language, width: v.width, height: v.height });
    return { width: v.width, height: v.height, sha256, bytes: v.data.length };
  }

  /** Quita la imagen de TMDB y vuelve a la anterior (historial) o, si no hay, a lo local/generado. Nada se borra: queda en el historial. */
  async release(id: string, kind: TmdbKind): Promise<{ restored: string | null }> {
    this.container(id);
    const store = this.store;
    const meta = store.readMeta(id);
    const o = meta?.origin?.[kind];
    if (!meta || o?.kind !== 'tmdb') throw new HttpError(409, 'NOT_TMDB', 'Esta imagen no proviene de TMDB.');
    let restored: string | null = null;
    if (kind === 'logo') {
      await fs.mkdir(store.historyDir(id), { recursive: true });
      await fs.copyFile(store.file(id, 'logo.png'), path.join(store.historyDir(id), `logo-${Date.now()}-tmdb.png`)).catch(() => undefined);
      await store.remove(store.file(id, 'logo.png'));
    } else {
      const prev = (await store.listHistory(id)).find((h) => h.kind === kind && h.origin !== 'tmdb');
      if (prev) {
        const data = await fs.readFile(path.join(store.historyDir(id), prev.file));
        await store.archive(id, kind, 'tmdb');
        await store.writeAtomic(store.file(id, `${kind}.jpg`), data);
        restored = prev.file;
        meta.origin = { ...(meta.origin ?? {}), [kind]: { kind: 'admin-restored', at: Date.now(), sha256: createHash('sha256').update(data).digest('hex'), generator: GENERATOR_VERSION } };
        await store.writeMeta(id, meta);
        this.library.requestRefresh();
        return { restored };
      }
      await store.archive(id, kind, 'tmdb');
      await store.remove(store.file(id, `${kind}.jpg`));
    }
    const origin = { ...(meta.origin ?? {}) };
    delete origin[kind];
    meta.origin = origin;
    await store.writeMeta(id, meta);
    this.library.requestRefresh();
    return { restored };
  }

  // ── actualización masiva ─────────────────────────────────────────────────────
  bulkState(): BulkState {
    return this.bulk;
  }

  private ids(filter?: string[]): string[] {
    const all = [...this.library.listSeries().map((s) => s.id), ...this.library.listMovies().map((m) => m.id)];
    return filter ? all.filter((i) => filter.includes(i)) : all;
  }

  /** Fase 1 (sin escribir nada): busca coincidencias y calcula qué se cambiaría. */
  startBulkPreview(opts: { ids?: string[]; language?: string; concurrency?: number }): BulkState {
    if (!this.client.configured) throw new HttpError(503, 'TMDB_NOT_CONFIGURED', 'TMDB no está configurado: define TMDB_READ_ACCESS_TOKEN en el servidor.');
    if (this.bulk.phase === 'previewing' || this.bulk.phase === 'applying') throw new HttpError(409, 'BULK_RUNNING', 'Ya hay una actualización masiva en curso.');
    const language = (TMDB_LANGS as readonly string[]).includes(opts.language ?? '') ? (opts.language as string) : 'es';
    const ids = this.ids(opts.ids);
    const run = ++this.bulkRun;
    this.bulk = { id: `b${run}-${Date.now().toString(36)}`, phase: 'previewing', language, total: ids.length, done: 0, startedAt: Date.now(), items: [] };
    const state = this.bulk;
    void (async () => {
      const queue = [...ids];
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          if (this.bulk !== state) return;
          state.items.push(await this.planOne(id, language));
          state.done++;
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, Math.max(1, opts.concurrency ?? 2)) }, worker));
      if (this.bulk === state) {
        state.items.sort((a, b) => a.name.localeCompare(b.name));
        state.phase = 'ready';
      }
    })();
    return state;
  }

  private async planOne(id: string, language: string): Promise<BulkItem> {
    const dto = this.library.getContainer(id);
    const base: BulkItem = { id, name: dto?.name ?? id, mediaType: this.mediaOf(id), verdict: 'none', match: null, alternatives: [], plan: {}, skipped: {}, state: 'pending' };
    try {
      const stored = await this.getMatch(id);
      if (!stored) {
        const r = await this.search(id);
        const j = judge(r.results, this.query(id));
        base.verdict = j.verdict;
        base.alternatives = r.results.slice(0, 4).map((h) => ({ tmdbId: h.id, title: h.title || h.originalTitle, year: h.year, score: h.score }));
        if (j.verdict !== 'confident' || !j.best) {
          base.state = 'skipped';
          base.note = j.verdict === 'none' ? 'Sin resultados en TMDB.' : 'Coincidencia ambigua: elígela a mano en Artwork Studio.';
          return base;
        }
        base.match = { tmdbId: j.best.id, title: j.best.title || j.best.originalTitle, year: j.best.year, score: j.best.score, by: 'auto' };
      } else {
        base.verdict = 'matched';
        base.match = { tmdbId: stored.tmdbId, title: stored.title, year: stored.year, score: null, by: 'stored' };
      }
      const imgs = await this.guard(() => this.client.images(base.mediaType, base.match!.tmdbId));
      const order = [language, ...['es', 'en', 'ja'].filter((l) => l !== language), 'null'];
      const textlessFirst = ['null', 'en', language, 'ja', 'es'];
      const picks: Record<TmdbKind, ImageCandidate | undefined> = {
        poster: TmdbService.pick(this.toCandidates(id, 'poster', imgs.posters), order),
        backdrop: TmdbService.pick(this.toCandidates(id, 'backdrop', imgs.backdrops), textlessFirst),
        logo: TmdbService.pick(this.toCandidates(id, 'logo', imgs.logos), order),
      };
      for (const kind of ['poster', 'backdrop', 'logo'] as const) {
        const c = picks[kind];
        if (!c) { base.skipped[kind] = 'TMDB no tiene una imagen válida'; continue; }
        const prot = this.protection(id, kind);
        if (prot) base.skipped[kind] = prot;
        else base.plan[kind] = c;
      }
      base.state = Object.keys(base.plan).length ? 'ready' : 'skipped';
      return base;
    } catch (err) {
      base.verdict = 'error';
      base.state = 'failed';
      base.note = err instanceof Error ? err.message : 'Error desconocido';
      return base;
    }
  }

  /** Fase 2: aplica lo previsualizado (solo coincidencias seguras y elementos no protegidos), con concurrencia limitada. */
  startBulkApply(opts: { ids?: string[] }): BulkState {
    const state = this.bulk;
    if (state.phase !== 'ready') throw new HttpError(409, 'NO_PREVIEW', 'Genera primero la previsualización.');
    const targets = state.items.filter((i) => i.state === 'ready' && (!opts.ids || opts.ids.includes(i.id)));
    state.phase = 'applying';
    state.total = targets.length;
    state.done = 0;
    void (async () => {
      const queue = [...targets];
      const worker = async () => {
        for (let it = queue.shift(); it; it = queue.shift()) {
          try {
            if (it.match && it.match.by === 'auto') await this.setMatch(it.id, it.match.tmdbId, it.mediaType, 'auto');
            for (const kind of ['poster', 'backdrop', 'logo'] as const) {
              const c = it.plan[kind];
              if (c) await this.apply(it.id, { kind, filePath: c.filePath, language: c.language });
            }
            it.state = 'applied';
          } catch (err) {
            it.state = 'failed';
            it.note = err instanceof Error ? err.message : 'Error';
          }
          state.done++;
        }
      };
      await Promise.all(Array.from({ length: 2 }, worker));
      state.phase = 'done';
    })();
    return state;
  }

  cancelBulk(): void {
    this.bulk = { ...this.bulk, id: this.bulk.id, phase: 'idle', items: [] };
    this.bulkRun++;
  }
}
