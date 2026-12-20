import fs from 'node:fs/promises';
import sharp from 'sharp';
import type { ArtworkCandidate, ArtworkDetail, ArtworkItemInfo, ArtworkVersion } from '../../contracts/admin.js';
import { HttpError } from '../../errors.js';
import type { LibraryService } from '../library.service.js';
import { ID_PATTERN } from '../ids.js';
import { stamp, type CandidateInfo } from './FrameArtworkService.js';
import { GENERATOR_VERSION, type ArtworkOrigin } from './GeneratedStore.js';

const NOTE = 'Las carátulas generadas se componen con fotogramas de tus propios vídeos; no son material oficial.';
const HISTORY_FILE = /^(poster|backdrop)-\d+-[a-z]+\.jpg$/;
const CANDIDATE_FILE = /^c\d{2}\.jpg$/;

const isHistoryFile = (f: string) => HISTORY_FILE.test(f);
const isCandidateFile = (f: string) => CANDIDATE_FILE.test(f);

/** Acciones del Artwork Manager. Nunca toca `media/`: todo vive en data/generated-artwork/<serie>/. */
export class ArtworkAdmin {
  constructor(private readonly library: LibraryService) {}

  private store() {
    return this.library.artwork.store;
  }

  private series(id: string) {
    if (!ID_PATTERN.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador inválido.');
    const dto = this.library.getContainer(id);
    if (!dto) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie o película no encontrada.');
    return dto;
  }

  private async item(seriesId: string, kind: 'poster' | 'backdrop', url: string | null, local: boolean): Promise<ArtworkItemInfo> {
    const file = this.library.resolveArtwork(seriesId, kind);
    const meta = this.store().readMeta(seriesId);
    const origin: ArtworkOrigin | undefined = meta?.origin?.[kind];
    let width: number | null = null;
    let height: number | null = null;
    let bytes: number | null = null;
    let mtime: number | null = null;
    if (file) {
      const st = await fs.stat(file.path).catch(() => null);
      if (st) {
        bytes = st.size;
        mtime = Math.round(st.mtimeMs);
      }
      const m = await sharp(file.path).metadata().catch(() => null);
      width = m?.width ?? null;
      height = m?.height ?? null;
    }
    let kindOut: ArtworkItemInfo['origin'] = 'none';
    if (file) {
      if (origin?.kind === 'tmdb' && file.path.startsWith(this.store().root)) kindOut = 'tmdb';
      else if (local) kindOut = 'local';
      else if (file.path.endsWith('.svg')) kindOut = 'svg';
      else kindOut = origin?.kind === 'admin-selected' || origin?.kind === 'admin-restored' ? 'admin' : 'generated';
    }
    return { kind, url, origin: kindOut, width, height, bytes, generatedAt: origin?.at ?? mtime, source: origin?.source ?? null, editable: !local,
      provenance: {
        generator: origin?.generator ?? null, sha256: origin?.sha256 ?? null, approved: origin?.approved === true, locked: origin?.locked === true,
        previous: origin?.previous ?? null, provider: origin?.provider ?? null, hasBase: kind === 'poster' && (await this.store().exists(this.store().file(seriesId, 'poster-base.jpg'))),
      } };
  }

  async detail(seriesId: string): Promise<ArtworkDetail> {
    const dto = this.series(seriesId);
    const store = this.store();
    const history: ArtworkVersion[] = (await store.listHistory(seriesId)).map((h) => ({
      ...h, url: `/api/admin/artwork/${seriesId}/history/${h.file}`,
    }));
    let candidates: ArtworkCandidate[] = [];
    let candidatesAt: number | null = null;
    try {
      const raw = JSON.parse(await fs.readFile(`${store.candidatesDir(seriesId)}/candidates.json`, 'utf8')) as { at: number; items: CandidateInfo[] };
      candidatesAt = raw.at;
      candidates = raw.items.map((c) => ({ id: c.id, season: c.season, episode: c.episode, seconds: c.seconds, scores: c.scores, url: `/api/admin/artwork/${seriesId}/candidates/${c.id}.jpg` }));
    } catch {
      /* aún sin candidatos */
    }
    const meta = store.readMeta(seriesId);
    return {
      seriesId, name: dto.artworkTitle ?? dto.name,
      poster: await this.item(seriesId, 'poster', dto.posterUrl, dto.hasCustomPoster),
      backdrop: await this.item(seriesId, 'backdrop', dto.backdropUrl, dto.hasCustomBackdrop),
      logo: this.logoInfo(seriesId, dto.logoUrl),
      history, candidates, candidatesAt,
      generatorVersion: meta?.engine ?? 1,
      note: NOTE,
    };
  }

  private logoInfo(seriesId: string, url: string | null): ArtworkDetail['logo'] {
    const o = this.store().readMeta(seriesId)?.origin?.logo;
    return { url, origin: !url ? 'none' : o?.kind === 'tmdb' ? 'tmdb' : 'local', provider: o?.provider ?? null, locked: o?.locked === true };
  }

  /** Una imagen de TMDB aplicada no se rehace con fotogramas: primero hay que quitarla (queda en el historial). */
  private notTmdb(seriesId: string, kind: 'poster' | 'backdrop'): void {
    if (this.store().readMeta(seriesId)?.origin?.[kind]?.kind === 'tmdb') throw new HttpError(409, 'TMDB_ARTWORK', `El ${kind} actual viene de TMDB: quítalo antes de generar uno desde fotogramas.`);
  }

  private editable(seriesId: string, kind: 'poster' | 'backdrop'): void {
    const dto = this.series(seriesId);
    if (this.store().readMeta(seriesId)?.origin?.[kind]?.kind === 'tmdb') return; // TMDB prevalece sobre lo local
    if ((kind === 'poster' && dto.hasCustomPoster) || (kind === 'backdrop' && dto.hasCustomBackdrop)) {
      throw new HttpError(409, 'LOCAL_ARTWORK', `Esta serie tiene un ${kind} propio en media/: HomeFlix nunca lo reemplaza. Bórralo tú si quieres usar uno generado.`);
    }
  }

  /** Encola la regeneración (trabajo interactivo). */
  regenerate(seriesId: string, what: { poster?: boolean; backdrop?: boolean; thumbnails?: boolean }): { queued: string[] } {
    this.series(seriesId);
    const scanned = this.library.getScanned(seriesId);
    if (!scanned) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    if (!this.library.media.ffmpegAvailable) throw new HttpError(409, 'NO_FFMPEG', 'FFmpeg no está disponible: no se pueden generar carátulas.');
    const queued: string[] = [];
    for (const k of ['poster', 'backdrop'] as const) {
      if (!what[k]) continue;
      this.editable(seriesId, k);
      this.notTmdb(seriesId, k);
      if (this.store().readMeta(seriesId)?.origin?.[k]?.locked) throw new HttpError(409, 'ARTWORK_LOCKED', `El ${k} está bloqueado: desbloquéalo antes de regenerarlo.`);
    }
    if (what.poster || what.backdrop) {
      if (this.library.media.regenerateArtwork(scanned, { poster: !!what.poster, backdrop: !!what.backdrop })) queued.push('artwork');
      else throw new HttpError(409, 'ALREADY_QUEUED', 'Ya hay una regeneración en curso para esta serie.');
    }
    if (what.thumbnails) {
      const n = this.library.media.regenerateThumbnails(scanned);
      if (n > 0) queued.push(`thumbnails:${n}`);
    }
    if (queued.length === 0) throw new HttpError(400, 'NOTHING_TO_DO', 'No se pidió regenerar nada.');
    return { queued };
  }

  findCandidates(seriesId: string): void {
    this.series(seriesId);
    const scanned = this.library.getScanned(seriesId);
    if (!scanned || !this.library.media.buildCandidates(scanned)) throw new HttpError(409, 'ALREADY_QUEUED', 'No se pudo iniciar la búsqueda (FFmpeg ausente o ya en curso).');
  }

  async select(seriesId: string, candidateId: string, kind: 'poster' | 'backdrop', focusX?: number): Promise<void> {
    const dto = this.series(seriesId);
    this.editable(seriesId, kind);
    this.notTmdb(seriesId, kind);
    if (!isCandidateFile(`${candidateId}.jpg`)) throw new HttpError(400, 'INVALID_INPUT', 'Candidato inválido.');
    const gen = this.library.media.artworkGenerator;
    if (!gen) throw new HttpError(409, 'NO_FFMPEG', 'FFmpeg no está disponible.');
    let item: CandidateInfo | undefined;
    try {
      const raw = JSON.parse(await fs.readFile(`${this.store().candidatesDir(seriesId)}/candidates.json`, 'utf8')) as { items: CandidateInfo[] };
      item = raw.items.find((c) => c.id === candidateId);
    } catch {
      /* sin candidatos */
    }
    if (!item) throw new HttpError(404, 'CANDIDATE_NOT_FOUND', 'Candidato no encontrado. Busca candidatos de nuevo.');
    await gen.applyCandidate(seriesId, dto.artworkTitle ?? dto.name, item, kind, focusX);
    this.library.requestRefresh();
  }

  async restore(seriesId: string, file: string): Promise<void> {
    this.series(seriesId);
    if (!isHistoryFile(file)) throw new HttpError(400, 'INVALID_INPUT', 'Versión inválida.');
    const kind = file.startsWith('poster') ? 'poster' : 'backdrop';
    this.editable(seriesId, kind);
    const store = this.store();
    const src = `${store.historyDir(seriesId)}/${file}`;
    if (!(await store.exists(src))) throw new HttpError(404, 'VERSION_NOT_FOUND', 'Esa versión ya no existe.');
    const data = await fs.readFile(src);
    const meta = store.readMeta(seriesId);
    const prevFile = await store.archive(seriesId, kind, (meta?.origin?.[kind]?.kind ?? 'auto').replace(/[^a-z]/g, ''));
    await store.writeAtomic(store.file(seriesId, `${kind}.jpg`), data);
    const next = meta ?? { version: GENERATOR_VERSION, name: this.series(seriesId).name, failed: [] };
    next.origin = { ...(next.origin ?? {}), [kind]: stamp({ kind: 'admin-restored', at: Date.now(), locked: true }, data, prevFile) };
    next.failed = next.failed.filter((f) => f !== kind);
    await store.writeMeta(seriesId, next);
    this.library.requestRefresh();
  }

  /** Aprobar / bloquear una carátula generada. Bloqueada = ninguna regeneración automática la sustituye. */
  async setState(seriesId: string, kind: 'poster' | 'backdrop', state: { approved?: boolean; locked?: boolean }): Promise<void> {
    this.series(seriesId);
    this.editable(seriesId, kind);
    const store = this.store();
    const meta = store.readMeta(seriesId);
    const cur = meta?.origin?.[kind];
    if (!meta || !cur) throw new HttpError(409, 'NO_PROVENANCE', 'Esta imagen no tiene registro de generación; genera o elige una primero.');
    const next = { ...cur };
    if (state.approved !== undefined) next.approved = state.approved;
    if (state.locked !== undefined) next.locked = state.locked;
    meta.origin = { ...(meta.origin ?? {}), [kind]: next };
    await store.writeMeta(seriesId, meta);
  }

  /** Recompone el poster con la identidad gráfica actual a partir de la base guardada (sin reelegir fotograma). */
  async recompose(seriesId: string): Promise<void> {
    const dto = this.series(seriesId);
    this.editable(seriesId, 'poster');
    this.notTmdb(seriesId, 'poster');
    const gen = this.library.media.artworkGenerator;
    if (!gen) throw new HttpError(409, 'NO_FFMPEG', 'FFmpeg no está disponible.');
    if (!(await gen.recompose(seriesId, dto.artworkTitle ?? dto.name))) throw new HttpError(409, 'NO_BASE', 'Este poster es anterior a la separación base/composición: no se puede recomponer sin elegir otro fotograma.');
    this.library.requestRefresh();
  }

  candidateFile(seriesId: string, file: string): string {
    this.series(seriesId);
    if (!isCandidateFile(file)) throw new HttpError(400, 'INVALID_INPUT', 'Archivo inválido.');
    return `${this.store().candidatesDir(seriesId)}/${file}`;
  }

  historyFile(seriesId: string, file: string): string {
    this.series(seriesId);
    if (!isHistoryFile(file)) throw new HttpError(400, 'INVALID_INPUT', 'Archivo inválido.');
    return `${this.store().historyDir(seriesId)}/${file}`;
  }
}
