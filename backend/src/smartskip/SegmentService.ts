import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { SEGMENT_KINDS, type PlayerSegment, type SegmentDto, type SegmentEpisodeDto, type SegmentJobState, type SegmentKind, type SegmentSeriesRow, type SegmentSource, type SegmentStatus, type SmartSkipStats } from '../contracts/segments.js';
import { HttpError } from '../errors.js';
import type { Db } from '../persistence/db.js';
import { run as runTool } from '../media/tools.js';
import { bestMatch, FRAME_SEC, SAMPLE_RATE, fingerprint, type Fingerprint } from './fingerprint.js';

/** Ventanas que se analizan (s). El audio fuera de ellas no se decodifica. */
const INTRO_WINDOW = 420;
const CREDITS_WINDOW = 300;
const MIN_EPISODE = 600;
const INTRO_RANGE: [number, number] = [15, 200];
const CREDITS_RANGE: [number, number] = [20, 300];
/** Pares comparados por episodio (vecinos en la temporada). */
const PEER_SPAN = 3;
const NICE = '/usr/bin/nice';

interface SegRow { id: number; episode_id: string; series_id: string; kind: string; start_s: number; end_s: number; source: string; confidence: number | null; status: string; updated_at: number }
const toDto = (r: SegRow): SegmentDto => ({ id: r.id, episodeId: r.episode_id, kind: r.kind as SegmentKind, start: r.start_s, end: r.end_s, source: r.source as SegmentSource, confidence: r.confidence, status: r.status as SegmentStatus, updatedAt: r.updated_at });

export interface EpisodeRef { id: string; seriesId: string; season: number; number: number; title: string; durationSeconds: number | null; sizeBytes: number; playable: boolean }

export interface SegmentDeps {
  db: Db;
  ffmpeg: string | null;
  /** Para conocer la duración de episodios aún sin analizar por la cola de medios. */
  ffprobe?: string | null;
  now?: () => number;
  /** Datos de la biblioteca (la ruta absoluta nunca sale del backend). */
  seriesEpisodes: (seriesId: string) => EpisodeRef[] | null;
  seriesName: (seriesId: string) => string | null;
  allSeriesIds: () => string[];
  episode: (episodeId: string) => (EpisodeRef & { absPath: string }) | null;
  /** Solo pruebas: duración mínima del episodio y tamaño de las ventanas (por defecto 600 s / 420 s / 300 s). */
  tuning?: { minEpisodeSeconds?: number; introWindow?: number; creditsWindow?: number };
  /** ¿Hay reproducción activa? El análisis espera mientras la haya. */
  playbackBusy: () => boolean;
  log?: (level: 'info' | 'warn' | 'error', msg: string, ctx?: Record<string, unknown>) => void;
}

const STAT_NAMES = ['skip_intro', 'skip_recap', 'skip_credits', 'auto_next', 'next_click', 'ambient'] as const;
export type CinemaStat = (typeof STAT_NAMES)[number];
export const isCinemaStat = (v: unknown): v is CinemaStat => typeof v === 'string' && (STAT_NAMES as readonly string[]).includes(v);

const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };

export class SegmentService {
  private readonly now: () => number;
  private queue: Array<{ seriesId: string; season: number | null }> = [];
  private worker: Promise<void> | null = null;
  private cancelled = false;
  private state: SegmentJobState = { running: false, waitingForPlayback: false, label: null, done: 0, total: 0, queued: 0, startedAt: null, lastError: null };

  constructor(private readonly d: SegmentDeps) {
    this.now = d.now ?? Date.now;
  }

  // ── Lectura ────────────────────────────────────────────────────────────────
  /** Intervalos APROBADOS de un episodio (lo único que ve el reproductor). */
  forPlayer(episodeId: string): PlayerSegment[] {
    return this.d.db
      .all<SegRow>("SELECT * FROM media_segments WHERE episode_id = ? AND status = 'approved' AND end_s > start_s", episodeId)
      .map((r) => ({ kind: r.kind as SegmentKind, start: r.start_s, end: r.end_s }));
  }

  jobState(): SegmentJobState {
    return { ...this.state, queued: this.queue.length };
  }

  stats(): SmartSkipStats {
    const c = (sql: string, ...p: Array<string | number>) => this.d.db.get<{ n: number }>(sql, ...p)?.n ?? 0;
    const sums = this.d.db.get<{ ms: number | null; n: number }>('SELECT SUM(duration_ms) ms, COUNT(*) n FROM segment_analysis') ?? { ms: 0, n: 0 };
    const stat = (name: CinemaStat) => this.d.db.get<{ n: number | null }>('SELECT SUM(n) n FROM cinema_stats WHERE name = ?', name)?.n ?? 0;
    return {
      introsDetected: c("SELECT COUNT(*) n FROM media_segments WHERE kind = 'intro' AND source = 'auto'"),
      pendingApproval: c("SELECT COUNT(*) n FROM media_segments WHERE status = 'pending'"),
      approved: c("SELECT COUNT(*) n FROM media_segments WHERE status = 'approved'"),
      manual: c("SELECT COUNT(*) n FROM media_segments WHERE source = 'manual'"),
      analyzedEpisodes: sums.n,
      analysisSecondsTotal: Math.round((sums.ms ?? 0) / 100) / 10,
      analysisSecondsAvg: sums.n > 0 ? Math.round((sums.ms ?? 0) / sums.n / 100) / 10 : null,
      skipped: { intro: stat('skip_intro'), recap: stat('skip_recap'), credits: stat('skip_credits') },
      autoNextEpisode: stat('auto_next'),
      nextEpisodeClicks: stat('next_click'),
      ambientActivations: stat('ambient'),
    };
  }

  seriesRows(): SegmentSeriesRow[] {
    const out: SegmentSeriesRow[] = [];
    const seg = new Map(this.d.db.all<{ series_id: string; detected: number; pending: number; approved: number }>(
      "SELECT series_id, SUM(source='auto') detected, SUM(status='pending') pending, SUM(status='approved') approved FROM media_segments GROUP BY series_id").map((r) => [r.series_id, r]));
    const ana = new Map(this.d.db.all<{ series_id: string; n: number }>('SELECT series_id, COUNT(*) n FROM segment_analysis GROUP BY series_id').map((r) => [r.series_id, r.n]));
    for (const id of this.d.allSeriesIds()) {
      const eps = this.d.seriesEpisodes(id);
      if (!eps) continue;
      const s = seg.get(id);
      out.push({ seriesId: id, name: this.d.seriesName(id) ?? id, episodes: eps.filter((e) => e.season > 0).length, analyzed: ana.get(id) ?? 0, detected: s?.detected ?? 0, pending: s?.pending ?? 0, approved: s?.approved ?? 0 });
    }
    return out.sort((a, b) => b.pending - a.pending || b.analyzed - a.analyzed || a.name.localeCompare(b.name, 'es'));
  }

  seriesDetail(seriesId: string): SegmentEpisodeDto[] {
    const eps = this.d.seriesEpisodes(seriesId);
    if (!eps) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    const segs = this.d.db.all<SegRow>('SELECT * FROM media_segments WHERE series_id = ?', seriesId);
    const ana = new Map(this.d.db.all<{ episode_id: string; analyzed_at: number; result: string; note: string | null }>('SELECT episode_id, analyzed_at, result, note FROM segment_analysis WHERE series_id = ?', seriesId).map((r) => [r.episode_id, r]));
    return eps.map((e) => ({
      episodeId: e.id, season: e.season, number: e.number, title: e.title, durationSeconds: e.durationSeconds,
      analyzed: ana.has(e.id), analyzedAt: ana.get(e.id)?.analyzed_at ?? null, result: ana.get(e.id)?.result ?? null, note: ana.get(e.id)?.note ?? null,
      segments: segs.filter((s) => s.episode_id === e.id).map(toDto).sort((a, b) => a.start - b.start),
    }));
  }

  // ── Edición manual ─────────────────────────────────────────────────────────
  private validInterval(episodeId: string, kind: unknown, start: unknown, end: unknown): { ep: EpisodeRef; kind: SegmentKind; start: number; end: number } {
    const ep = this.d.episode(episodeId);
    if (!ep) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    if (typeof kind !== 'string' || !(SEGMENT_KINDS as readonly string[]).includes(kind)) throw new HttpError(400, 'INVALID_KIND', 'Tipo de segmento no válido.');
    const s = Number(start);
    const e = Number(end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s) throw new HttpError(400, 'INVALID_INTERVAL', 'El intervalo no es válido (el fin debe ser mayor que el inicio).');
    if (ep.durationSeconds && e > ep.durationSeconds + 1) throw new HttpError(400, 'INVALID_INTERVAL', 'El intervalo supera la duración del episodio.');
    if (e - s < 3) throw new HttpError(400, 'INVALID_INTERVAL', 'El intervalo debe durar al menos 3 segundos.');
    return { ep, kind: kind as SegmentKind, start: Math.round(s * 10) / 10, end: Math.round(e * 10) / 10 };
  }

  /** Crea o corrige un intervalo a mano (queda aprobado: lo decide una persona). */
  setManual(episodeId: string, kind: unknown, start: unknown, end: unknown): SegmentDto {
    const v = this.validInterval(episodeId, kind, start, end);
    const t = this.now();
    this.d.db.run(
      `INSERT INTO media_segments (episode_id, series_id, kind, start_s, end_s, source, confidence, status, created_at, updated_at) VALUES (?,?,?,?,?,'manual',NULL,'approved',?,?)
       ON CONFLICT(episode_id, kind) DO UPDATE SET start_s = excluded.start_s, end_s = excluded.end_s, source = 'manual', confidence = NULL, status = 'approved', updated_at = excluded.updated_at`,
      episodeId, v.ep.seriesId, v.kind, v.start, v.end, t, t,
    );
    return toDto(this.d.db.get<SegRow>('SELECT * FROM media_segments WHERE episode_id = ? AND kind = ?', episodeId, v.kind)!);
  }

  setStatus(ids: number[], status: SegmentStatus): number {
    if (!['pending', 'approved', 'disabled'].includes(status)) throw new HttpError(400, 'INVALID_STATUS', 'Estado no válido.');
    let n = 0;
    this.d.db.transaction(() => { for (const id of ids.slice(0, 2000)) { this.d.db.run('UPDATE media_segments SET status = ?, updated_at = ? WHERE id = ?', status, this.now(), id); n++; } });
    return n;
  }

  /** Aprueba las detecciones pendientes de una serie con confianza ≥ umbral. */
  approvePending(seriesId: string, minConfidence: number): number {
    const rows = this.d.db.all<{ id: number }>("SELECT id FROM media_segments WHERE series_id = ? AND status = 'pending' AND confidence >= ?", seriesId, minConfidence);
    return this.setStatus(rows.map((r) => r.id), 'approved');
  }

  remove(episodeId: string, kind: unknown): void {
    this.d.db.run('DELETE FROM media_segments WHERE episode_id = ? AND kind = ?', episodeId, String(kind));
  }

  /** Copia el intervalo de un episodio a otros (manual y aprobado). No toca los que superan su duración. */
  applyTo(sourceEpisodeId: string, kind: unknown, targetIds: string[]): { applied: number; skipped: number } {
    if (typeof kind !== 'string' || !(SEGMENT_KINDS as readonly string[]).includes(kind)) throw new HttpError(400, 'INVALID_KIND', 'Tipo de segmento no válido.');
    const src = this.d.db.get<SegRow>('SELECT * FROM media_segments WHERE episode_id = ? AND kind = ?', sourceEpisodeId, kind);
    if (!src) throw new HttpError(404, 'SEGMENT_NOT_FOUND', 'El episodio de origen no tiene ese intervalo.');
    let applied = 0;
    let skipped = 0;
    for (const id of targetIds.slice(0, 500)) {
      if (id === sourceEpisodeId) continue;
      try { this.setManual(id, kind, src.start_s, src.end_s); applied++; } catch { skipped++; }
    }
    return { applied, skipped };
  }

  bump(name: CinemaStat): void {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    this.d.db.run('INSERT INTO cinema_stats (day, name, n) VALUES (?,?,1) ON CONFLICT(day, name) DO UPDATE SET n = n + 1', day, name);
  }

  // ── Análisis en segundo plano ─────────────────────────────────────────────
  enqueue(seriesId: string, season: number | null = null): void {
    if (!this.d.ffmpeg) throw new HttpError(503, 'NO_FFMPEG', 'FFmpeg no está disponible: no se puede analizar el audio.');
    if (!this.d.seriesEpisodes(seriesId)) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    if (!this.queue.some((q) => q.seriesId === seriesId && q.season === season)) this.queue.push({ seriesId, season });
    this.cancelled = false;
    this.worker ??= this.loop().finally(() => { this.worker = null; });
  }

  enqueueAll(): number {
    let n = 0;
    for (const id of this.d.allSeriesIds()) {
      const eps = this.d.seriesEpisodes(id);
      if (eps && eps.some((e) => e.season > 0 && !this.isAnalyzed(e))) { this.enqueue(id); n++; }
    }
    return n;
  }

  cancel(): void {
    this.cancelled = true;
    this.queue = [];
  }

  /** Espera a que termine el trabajo en curso (tests). */
  async idle(): Promise<void> {
    while (this.worker) await this.worker;
  }

  private isAnalyzed(e: EpisodeRef): boolean {
    const r = this.d.db.get<{ size_bytes: number }>('SELECT size_bytes FROM segment_analysis WHERE episode_id = ?', e.id);
    return !!r && r.size_bytes === e.sizeBytes;
  }

  private async loop(): Promise<void> {
    this.state = { ...this.state, running: true, startedAt: this.now(), lastError: null, done: 0, total: 0 };
    try {
      while (this.queue.length && !this.cancelled) {
        const job = this.queue.shift()!;
        try { await this.analyzeSeason(job.seriesId, job.season); } catch (err) {
          this.state.lastError = (err as Error).message;
          this.d.log?.('warn', 'Análisis de segmentos con error', { series: job.seriesId, error: (err as Error).message });
        }
      }
    } finally {
      this.state = { ...this.state, running: false, waitingForPlayback: false, label: null };
    }
  }

  private async waitIdle(): Promise<void> {
    while (this.d.playbackBusy() && !this.cancelled) {
      this.state.waitingForPlayback = true;
      await new Promise((r) => setTimeout(r, 5000));
    }
    this.state.waitingForPlayback = false;
  }

  /** PCM mono 8 kHz de una ventana. A baja prioridad (nice) para no competir con la reproducción. */
  private pcm(absPath: string, from: number, seconds: number): Promise<Int16Array> {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, from)), '-t', String(seconds), '-i', absPath, '-map', '0:a:0', '-vn', '-sn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-'];
    const useNice = fs.existsSync(NICE);
    const child = spawn(useNice ? NICE : this.d.ffmpeg!, useNice ? ['-n', '15', this.d.ffmpeg!, ...args] : args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const chunks: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => { err = (err + c.toString()).slice(-400); });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    return new Promise((resolve, reject) => {
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(new Error(`ffmpeg ${code}: ${err.trim().split('\n').pop() ?? ''}`));
        const buf = Buffer.concat(chunks);
        const n = Math.floor(buf.length / 2);
        const out = new Int16Array(n);
        for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2);
        resolve(out);
      });
    });
  }

  private async analyzeSeason(seriesId: string, season: number | null): Promise<void> {
    const all = (this.d.seriesEpisodes(seriesId) ?? []).filter((e) => e.season > 0 && e.playable && e.sizeBytes > 0 && (season === null || e.season === season));
    const bySeason = new Map<number, EpisodeRef[]>();
    for (const e of all) (bySeason.get(e.season) ?? bySeason.set(e.season, []).get(e.season)!).push(e);
    this.state.total += all.length;
    for (const [sn, eps] of bySeason) {
      eps.sort((a, b) => a.number - b.number);
      await this.analyzeGroup(seriesId, sn, eps);
    }
  }

  private async analyzeGroup(seriesId: string, season: number, eps: EpisodeRef[]): Promise<void> {
    const name = this.d.seriesName(seriesId) ?? seriesId;
    this.state.label = `${name} · T${season}`;
    const t0 = this.now();
    const minEp = this.d.tuning?.minEpisodeSeconds ?? MIN_EPISODE;
    const introW = this.d.tuning?.introWindow ?? INTRO_WINDOW;
    const creditsW = this.d.tuning?.creditsWindow ?? CREDITS_WINDOW;
    // Episodios aún sin sondear por la cola de medios: se mide la duración aquí (solo lectura) en vez de darlos por «demasiado cortos».
    for (const e of eps) {
      if (e.durationSeconds || !this.d.ffprobe) continue;
      const f = this.d.episode(e.id);
      if (!f) continue;
      try {
        const out = await runTool(this.d.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f.absPath], { timeoutMs: 30_000 });
        const n = Number(out.toString().trim());
        if (Number.isFinite(n) && n > 0) e.durationSeconds = n;
      } catch { /* sin duración: se registra como no analizable */ }
    }
    const longEnough = eps.filter((e) => (e.durationSeconds ?? 0) >= minEp);
    const intro = new Map<string, Fingerprint>();
    const credits = new Map<string, Fingerprint>();
    for (const e of longEnough) {
      if (this.cancelled) return;
      await this.waitIdle();
      const f = this.d.episode(e.id);
      if (!f) continue;
      try {
        intro.set(e.id, fingerprint(await this.pcm(f.absPath, 0, introW)));
        const cs = Math.max(0, (e.durationSeconds ?? 0) - creditsW);
        credits.set(e.id, fingerprint(await this.pcm(f.absPath, cs, creditsW)));
      } catch (err) {
        this.d.log?.('warn', 'No se pudo extraer el audio', { episode: e.id, error: (err as Error).message });
      }
      await new Promise((r) => setImmediate(r)); // cede el bucle de eventos entre episodios
    }
    const found = new Map<string, { intro?: Found; credits?: Found }>();
    const run = async (kind: 'intro' | 'credits', fps: Map<string, Fingerprint>, range: [number, number]) => {
      const ids = longEnough.filter((e) => fps.has(e.id)).map((e) => e.id);
      const matches = new Map<string, Array<{ s: number; e: number; q: number }>>();
      const push = (id: string, v: { s: number; e: number; q: number }) => (matches.get(id) ?? matches.set(id, []).get(id)!).push(v);
      const compared = new Map<string, number>();
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j <= Math.min(ids.length - 1, i + PEER_SPAN); j++) {
          if (this.cancelled) return;
          await this.waitIdle();
          const a = ids[i]!; const b = ids[j]!;
          compared.set(a, (compared.get(a) ?? 0) + 1); compared.set(b, (compared.get(b) ?? 0) + 1);
          const m = bestMatch(fps.get(a)!, fps.get(b)!, { minSeconds: range[0] });
          await new Promise((r) => setImmediate(r));
          if (!m || m.seconds > range[1]) continue;
          const ea = longEnough.find((x) => x.id === a)!; const eb = longEnough.find((x) => x.id === b)!;
          const base = (e: EpisodeRef) => (kind === 'intro' ? 0 : Math.max(0, (e.durationSeconds ?? 0) - creditsW));
          push(a, { s: base(ea) + (m.aStart + 1) * FRAME_SEC, e: base(ea) + (m.aEnd + 1) * FRAME_SEC, q: m.quality });
          push(b, { s: base(eb) + (m.bStart + 1) * FRAME_SEC, e: base(eb) + (m.bEnd + 1) * FRAME_SEC, q: m.quality });
        }
      }
      for (const id of ids) {
        const peers = compared.get(id) ?? 0;
        const ms = matches.get(id) ?? [];
        if (!peers || !ms.length) continue;
        // Consenso: los tramos que se solapan con la mediana.
        const mid = { s: median(ms.map((x) => x.s)), e: median(ms.map((x) => x.e)) };
        const agree = ms.filter((x) => Math.min(x.e, mid.e) - Math.max(x.s, mid.s) >= 0.6 * (mid.e - mid.s));
        if (agree.length < 2 && peers > 1) continue; // un único par no basta si había más para comparar
        const q = agree.reduce((a, x) => a + x.q, 0) / agree.length;
        const ratio = agree.length / peers;
        let conf = Math.min(1, ratio) * q;
        if (peers === 1) conf *= 0.6; // solo un episodio con el que comparar: confianza reducida
        const ep = longEnough.find((x) => x.id === id)!;
        const start = Math.round(median(agree.map((x) => x.s)) * 10) / 10;
        let end = Math.round(median(agree.map((x) => x.e)) * 10) / 10;
        if (kind === 'credits' && ep.durationSeconds && end > ep.durationSeconds - 4) end = Math.round(ep.durationSeconds * 10) / 10;
        if (end - start < range[0]) continue;
        (found.get(id) ?? found.set(id, {}).get(id)!)[kind] = { start, end, confidence: Math.round(conf * 100) / 100 };
      }
    };
    await run('intro', intro, INTRO_RANGE);
    await run('credits', credits, CREDITS_RANGE);
    if (this.cancelled) return;

    const ms = this.now() - t0;
    const share = Math.max(1, Math.round(ms / Math.max(1, eps.length)));
    const t = this.now();
    this.d.db.transaction(() => {
      for (const e of eps) {
        const r = found.get(e.id);
        let result = 'none';
        let note: string | null = null;
        if (!longEnough.some((x) => x.id === e.id)) { result = 'skipped'; note = 'Episodio demasiado corto para analizar (se espera ≥ 10 min).'; }
        else if (longEnough.length < 2) { result = 'skipped'; note = 'No hay otro episodio de la temporada con el que comparar.'; }
        else if (!intro.has(e.id)) { result = 'error'; note = 'No se pudo extraer el audio.'; }
        else if (r?.intro || r?.credits) result = 'detected';
        else note = 'No se encontró un tramo repetido: puede no tener intro o créditos comunes. Defínelo a mano si hace falta.';
        // Se reemplazan las detecciones automáticas anteriores (nunca las manuales).
        for (const kind of ['intro', 'credits'] as const) {
          const cur = this.d.db.get<{ source: string }>('SELECT source FROM media_segments WHERE episode_id = ? AND kind = ?', e.id, kind);
          if (cur?.source === 'manual') continue;
          this.d.db.run("DELETE FROM media_segments WHERE episode_id = ? AND kind = ? AND source = 'auto'", e.id, kind);
          const f = r?.[kind];
          if (f) this.d.db.run("INSERT INTO media_segments (episode_id, series_id, kind, start_s, end_s, source, confidence, status, created_at, updated_at) VALUES (?,?,?,?,?,'auto',?,'pending',?,?)", e.id, seriesId, kind, f.start, f.end, f.confidence, t, t);
        }
        this.d.db.run(
          'INSERT INTO segment_analysis (episode_id, series_id, season, size_bytes, analyzed_at, duration_ms, result, note) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(episode_id) DO UPDATE SET series_id = excluded.series_id, season = excluded.season, size_bytes = excluded.size_bytes, analyzed_at = excluded.analyzed_at, duration_ms = excluded.duration_ms, result = excluded.result, note = excluded.note',
          e.id, seriesId, season, e.sizeBytes, t, share, result, note,
        );
      }
    });
    this.state.done += eps.length;
    this.d.log?.('info', 'Temporada analizada (Smart Skip)', { series: seriesId, season, episodes: eps.length, ms });
  }
}

interface Found { start: number; end: number; confidence: number }
