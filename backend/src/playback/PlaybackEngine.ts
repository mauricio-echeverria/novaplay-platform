import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ClientCaps, PlaybackMode, PlaybackResponse, PlaybackSourceInfo, PlaybackStage } from '../contracts/playback.js';
import { HttpError } from '../errors.js';
import { run, type MediaTools } from '../media/tools.js';
import { detectEncoder, type EncoderChoice } from './encoder.js';
import { buildArgs } from './ffmpegArgs.js';
import { SIDECAR_BASE_INDEX, cleanSrt, decodeSubtitle, placeNotes, findSidecars } from './sidecars.js';
import { PlaybackCache, type VariantMeta } from './PlaybackCache.js';
import { planPlayback, type Plan, type PlanOptions } from './planner.js';
import { probeDetailed, type DetailedSource } from './probeDetail.js';

/** Súbela si cambia cómo se generan las variantes (invalida las existentes). */
const ENGINE_VERSION = 1;
const STALL_MS = 120_000;
const FAILED_RETRY_MS = 15_000;
/**
 * Un trabajo solo existe mientras alguien lo sondea (GET /playback). Si nadie lo pide en este tiempo, el reproductor que
 * lo pidió se cerró: se cancela. Cualquier consumidor concurrente que siga sondeando renueva el interés, así que nunca se
 * cancela un trabajo que otro dispositivo sigue esperando. Los márgenes cubren pestañas en segundo plano (el navegador
 * limita sus temporizadores).
 */
const QUEUED_ORPHAN_MS = 60_000;
const RUNNING_ORPHAN_MS = 120_000;

export interface EngineOptions {
  tools: MediaTools | null;
  cache: PlaybackCache;
  encoderPref?: 'auto' | 'videotoolbox' | 'libx264';
  threads?: number;
  /** Trabajos simultáneos (los de vídeo siempre de uno en uno). */
  concurrency?: number;
  resolveEpisode: (id: string) => { absPath: string; ext: string } | undefined;
  log?: (level: 'info' | 'warn' | 'error', msg: string, ctx?: Record<string, unknown>) => void;
  now?: () => number;
}

interface Job {
  key: string;
  episodeId: string;
  sig: string;
  plan: Plan;
  src: string;
  info: DetailedSource;
  encoder: EncoderChoice;
  state: 'queued' | 'running' | 'failed';
  progress: number | null;
  speed: number | null;
  startedAt: number | null;
  lastProgressAt: number;
  error: string | null;
  failedAt: number | null;
  child: ChildProcess | null;
  /** Última vez que algún cliente preguntó por este trabajo. */
  lastInterestAt: number;
  cancelled: boolean;
  done: Promise<void>;
  resolveDone: () => void;
}

const stageOf = (m: PlaybackMode): PlaybackStage => (m === 'remux' ? 'remux' : m === 'audio-transcode' ? 'audio' : 'video');
const toSource = (i: DetailedSource): PlaybackSourceInfo => ({
  container: i.container, videoCodec: i.videoCodec, profile: i.profile, pixFmt: i.pixFmt, bitDepth: i.bitDepth, width: i.width, height: i.height,
  fps: i.fps, bitrate: i.bitrate, durationSeconds: i.durationSeconds, audioTracks: i.audioTracks, subtitleTracks: i.subtitleTracks,
});

/**
 * Motor de reproducción: decide el modo (Direct Play → Remux → Audio → Video), prepara bajo demanda UNA variante MP4
 * compatible por (episodio, modo, pista) con FFmpeg, la guarda en la caché local y la reutiliza. Los originales solo se leen.
 */
export class PlaybackEngine {
  private readonly jobs = new Map<string, Job>();
  private readonly queue: Job[] = [];
  private readonly running = new Set<Job>();
  private readonly infoCache = new Map<string, { sig: string; info: DetailedSource }>();
  private readonly subJobs = new Map<string, Promise<string>>();
  /** Variantes terminadas en este proceso y aún no entregadas: su primera respuesta «ready» no es de caché. */
  private readonly fresh = new Set<string>();
  private encoderPromise: Promise<EncoderChoice> | null = null;
  private readonly now: () => number;
  private closed = false;
  private cancelledJobs = 0;
  private reaper: NodeJS.Timeout | null = null;

  constructor(private readonly o: EngineOptions) {
    this.now = o.now ?? Date.now;
  }

  get available(): boolean {
    return this.o.tools !== null;
  }
  get cache(): PlaybackCache {
    return this.o.cache;
  }

  async init(): Promise<void> {
    const removed = await this.o.cache.init();
    if (removed) this.o.log?.('info', `Caché de reproducción: ${removed} archivo(s) incompleto(s) eliminado(s)`);
    await this.o.cache.enforceLimit();
  }

  encoder(): Promise<EncoderChoice> {
    if (!this.o.tools) return Promise.reject(new Error('FFmpeg no disponible'));
    this.encoderPromise ??= detectEncoder(this.o.tools, this.o.encoderPref).then((c) => {
      this.o.log?.('info', `Encoder de vídeo: ${c.encoder}`, { hardware: c.hardware, note: c.note });
      return c;
    });
    return this.encoderPromise;
  }

  private async detailed(episodeId: string, absPath: string, ext: string, sig: string): Promise<DetailedSource> {
    const hit = this.infoCache.get(episodeId);
    if (hit && hit.sig === sig) return hit.info;
    const info = await probeDetailed(this.o.tools!, absPath, ext);
    if (this.infoCache.size > 300) this.infoCache.delete(this.infoCache.keys().next().value as string);
    this.infoCache.set(episodeId, { sig, info });
    return info;
  }

  private keyFor(episodeId: string, sig: string, plan: Plan, enc: EncoderChoice): string {
    const encTag = plan.video === 'h264' ? enc.encoder : '-';
    return createHash('sha1').update([ENGINE_VERSION, episodeId, sig, plan.mode, plan.video, plan.audio, plan.audioStream ?? 'x', encTag].join('|')).digest('hex').slice(0, 16);
  }

  /** Decide y, si hace falta, arranca (o reutiliza) la preparación. Idempotente: el cliente puede sondearlo. */
  async resolve(episodeId: string, caps: ClientCaps, opts: PlanOptions = {}): Promise<PlaybackResponse> {
    const ep = this.o.resolveEpisode(episodeId);
    if (!ep) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    if (!this.o.tools) {
      return this.base(episodeId, { mode: 'direct', reason: 'FFmpeg no está instalado: no se puede adaptar el formato; se sirve el archivo original.', status: 'ready', url: `/api/stream/${episodeId}`, plan: null, source: null, enc: null });
    }
    let st;
    try {
      st = await fs.stat(ep.absPath);
    } catch {
      throw new HttpError(404, 'FILE_NOT_FOUND', 'El archivo ya no está disponible. Actualiza la biblioteca.');
    }
    if (st.size === 0) throw new HttpError(422, 'EMPTY_FILE', 'El archivo del episodio está vacío (0 bytes); probablemente la copia no terminó.');
    const sig = `${st.size}:${Math.floor(st.mtimeMs)}`;
    let info: DetailedSource;
    try {
      info = await this.detailed(episodeId, ep.absPath, ep.ext, sig);
      const side = await findSidecars(ep.absPath);
      if (side.length) info = { ...info, subtitleTracks: [...info.subtitleTracks, ...side.map(({ file: _f, ...t }) => t)] };
    } catch (err) {
      throw new HttpError(422, 'UNREADABLE_MEDIA', `FFprobe no pudo leer el archivo: ${(err as Error).message.slice(0, 160)}`);
    }
    const plan = planPlayback(info, caps, opts);
    const source = toSource(info);
    if (plan.mode === 'direct') {
      return this.base(episodeId, { mode: 'direct', reason: plan.reason, status: 'ready', url: `/api/stream/${episodeId}`, plan, source, enc: null });
    }
    const enc = await this.encoder();
    await this.o.cache.invalidate(episodeId, sig);
    const key = this.keyFor(episodeId, sig, plan, enc);
    const encName = plan.video === 'h264' ? enc.encoder : null;

    const ready = await this.o.cache.get(episodeId, key);
    if (ready) {
      this.o.cache.touch(key);
      return this.base(episodeId, { mode: plan.mode, reason: plan.reason, status: 'ready', url: `/api/playback/${episodeId}/${key}/stream`, plan, source, enc: encName, cached: !this.fresh.delete(key), bytes: ready.bytes });
    }
    let job = this.jobs.get(key);
    if (job?.state === 'failed' && this.now() - (job.failedAt ?? 0) > FAILED_RETRY_MS) {
      this.jobs.delete(key);
      job = undefined;
    }
    if (!job) job = this.enqueue({ key, episodeId, sig, plan, src: ep.absPath, info, encoder: enc });
    job.lastInterestAt = this.now();
    if (job.state === 'failed') {
      return this.base(episodeId, { mode: plan.mode, reason: plan.reason, status: 'failed', url: null, plan, source, enc: encName, error: job.error });
    }
    return this.base(episodeId, {
      mode: plan.mode, reason: plan.reason, status: 'preparing', url: null, plan, source, enc: encName,
      stage: job.state === 'queued' ? 'queued' : stageOf(plan.mode), progress: job.state === 'running' ? job.progress : null, speed: job.speed,
      eta: job.progress !== null && job.speed && job.speed > 0 && info.durationSeconds ? Math.max(0, Math.round((info.durationSeconds * (1 - job.progress)) / job.speed)) : null,
    });
  }

  private base(
    episodeId: string,
    v: { mode: PlaybackMode; reason: string; status: PlaybackResponse['status']; url: string | null; plan: Plan | null; source: PlaybackSourceInfo | null; enc: string | null; stage?: PlaybackStage | null; progress?: number | null; speed?: number | null; eta?: number | null; cached?: boolean; bytes?: number | null; error?: string | null },
  ): PlaybackResponse {
    return {
      episodeId,
      engine: { available: this.available, encoder: v.enc, hardware: v.enc === 'h264_videotoolbox' },
      mode: v.mode, reason: v.reason, status: v.status, stage: v.stage ?? null, progress: v.progress ?? null, speed: v.speed ?? null, etaSeconds: v.eta ?? null,
      url: v.url, cached: v.cached ?? false, error: v.error ?? null, source: v.source,
      selectedAudio: v.plan?.audioStream ?? null,
      video: v.plan ? { action: v.plan.video, encoder: v.enc } : null,
      audio: v.plan ? { action: v.plan.audio } : null,
      variantBytes: v.bytes ?? null,
    };
  }

  // ── Cola y ejecución ─────────────────────────────────────────────────────────
  private enqueue(p: Pick<Job, 'key' | 'episodeId' | 'sig' | 'plan' | 'src' | 'info' | 'encoder'>): Job {
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const job: Job = { ...p, state: 'queued', progress: null, speed: null, startedAt: null, lastProgressAt: this.now(), error: null, failedAt: null, child: null, lastInterestAt: this.now(), cancelled: false, done, resolveDone };
    this.jobs.set(job.key, job);
    this.queue.push(job);
    this.startReaper();
    this.pump();
    return job;
  }

  private pump(): void {
    if (this.closed) return;
    const limit = this.o.concurrency ?? 2;
    while (this.running.size < limit) {
      const i = this.queue.findIndex((j) => j.plan.video !== 'h264' || ![...this.running].some((r) => r.plan.video === 'h264'));
      if (i < 0) return;
      const job = this.queue.splice(i, 1)[0]!;
      this.running.add(job);
      void this.execute(job).finally(() => {
        this.running.delete(job);
        job.resolveDone();
        this.pump();
      });
    }
  }

  private async execute(job: Job): Promise<void> {
    const cache = this.o.cache;
    const part = cache.partFile(job.episodeId, job.key);
    job.state = 'running';
    job.startedAt = this.now();
    job.lastProgressAt = this.now();
    try {
      await fs.mkdir(cache.episodeDir(job.episodeId), { recursive: true });
      await fs.rm(part, { force: true });
      const args = buildArgs({ src: job.src, out: part, plan: job.plan, info: job.info, encoder: job.encoder.encoder, threads: this.o.threads ?? 4 });
      await this.runFfmpeg(job, args);
      const st = await fs.stat(part);
      if (st.size === 0) throw new Error('FFmpeg no produjo datos');
      await this.verify(part, job.info.durationSeconds);
      const buildMs = this.now() - (job.startedAt ?? this.now());
      const meta: VariantMeta = {
        key: job.key, episodeId: job.episodeId, sig: job.sig, mode: job.plan.mode, bytes: st.size, encoder: job.plan.video === 'h264' ? job.encoder.encoder : null,
        createdAt: this.now(), lastUsed: this.now(), buildMs, speed: job.info.durationSeconds ? Math.round((job.info.durationSeconds / (buildMs / 1000)) * 10) / 10 : null,
      };
      await cache.commit(meta);
      this.jobs.delete(job.key);
      this.fresh.add(job.key);
      this.o.log?.('info', `Variante lista: ${job.plan.mode}`, { episode: job.episodeId, ms: buildMs, mb: Math.round(st.size / 1048576), speed: meta.speed });
      await cache.enforceLimit(new Set([job.key]));
    } catch (err) {
      await fs.rm(part, { force: true }).catch(() => undefined);
      if (job.cancelled) {
        // Cancelación deliberada (nadie esperaba el resultado): no es un fallo; se olvida el trabajo para poder reintentarlo.
        this.jobs.delete(job.key);
        this.cancelledJobs++;
        this.o.log?.('info', `Preparación cancelada (${job.plan.mode}): ningún reproductor la esperaba`, { episode: job.episodeId });
        return;
      }
      job.state = 'failed';
      job.failedAt = this.now();
      job.error = (err as Error).message.slice(0, 300);
      this.o.log?.('warn', `Falló la preparación (${job.plan.mode})`, { episode: job.episodeId, error: job.error });
    }
  }

  /** El MP4 terminado debe durar lo mismo que el original (±2 %): nunca se publica una variante truncada. */
  private async verify(file: string, expected: number | null): Promise<void> {
    if (!expected) return;
    const out = await run(this.o.tools!.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeoutMs: 20_000 });
    const d = Number(out.toString('utf8').trim());
    if (!Number.isFinite(d) || Math.abs(d - expected) / expected > 0.02) throw new Error(`Duración incoherente (${d || '?'} s frente a ${Math.round(expected)} s): se descarta la variante`);
  }

  private runFfmpeg(job: Job, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.o.tools!.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      job.child = child;
      const total = job.info.durationSeconds;
      let buf = '';
      let errTail = '';
      const stall = setInterval(() => {
        if (this.now() - job.lastProgressAt > STALL_MS) {
          errTail += ' (sin progreso: se cancela)';
          child.kill('SIGKILL');
        }
      }, 5000);
      child.stdout.on('data', (d: Buffer) => {
        buf += d.toString('utf8');
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
          if (m && total) {
            // out_time_ms de FFmpeg está en microsegundos igual que out_time_us.
            job.progress = Math.min(0.999, Number(m[1]) / 1e6 / total);
            job.lastProgressAt = this.now();
          }
          const sp = /^speed=\s*([\d.]+)x/.exec(line);
          if (sp) job.speed = Number(sp[1]);
        }
      });
      child.stderr.on('data', (d: Buffer) => {
        errTail = (errTail + d.toString('utf8')).slice(-400);
      });
      child.on('error', (e) => {
        clearInterval(stall);
        reject(e);
      });
      child.on('close', (code, signal) => {
        clearInterval(stall);
        job.child = null;
        if (code === 0) {
          job.progress = 1;
          resolve();
        } else reject(new Error(`ffmpeg terminó con ${signal ?? `código ${code}`}: ${errTail.trim().split('\n').slice(-2).join(' ')}`));
      });
    });
  }

  // ── Subtítulos (texto → WebVTT, bajo demanda) ────────────────────────────────
  async subtitle(episodeId: string, streamIndex: number): Promise<string> {
    const ep = this.o.resolveEpisode(episodeId);
    if (!ep || !this.o.tools) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    const st = await fs.stat(ep.absPath).catch(() => null);
    if (!st) throw new HttpError(404, 'FILE_NOT_FOUND', 'El archivo ya no está disponible.');
    const sig = `${st.size}:${Math.floor(st.mtimeMs)}`;
    const info = await this.detailed(episodeId, ep.absPath, ep.ext, sig);
    const side = streamIndex >= SIDECAR_BASE_INDEX ? await findSidecars(ep.absPath) : [];
    const sidecar = side.find((x) => x.index === streamIndex);
    const t = sidecar ?? info.subtitleTracks.find((s) => s.index === streamIndex);
    if (!t) throw new HttpError(404, 'TRACK_NOT_FOUND', 'Pista de subtítulos no encontrada.');
    if (!t.textual) throw new HttpError(415, 'SUBTITLE_NOT_TEXT', 'Los subtítulos de imagen (PGS/VobSub) no se pueden convertir a texto.');
    const dir = this.o.cache.episodeDir(episodeId);
    const sideStat = sidecar ? await fs.stat(sidecar.file).catch(() => null) : null;
    const out = path.join(dir, `sub-${streamIndex}-${createHash('sha1').update(sig + (sideStat ? `:v3:${sideStat.size}:${Math.floor(sideStat.mtimeMs)}` : '')).digest('hex').slice(0, 8)}.vtt`);
    if (await fs.stat(out).then((s) => s.size > 0, () => false)) return out;
    let p = this.subJobs.get(out);
    if (!p) {
      p = (async () => {
        await fs.mkdir(dir, { recursive: true });
        const tmp = `${out}.part`;
        if (sidecar) {
          // Subtítulo externo: se normaliza a UTF-8 (muchos .srt antiguos vienen en Latin-1) y se convierte a WebVTT.
          const src = `${out}.src.srt`;
          await fs.writeFile(src, cleanSrt(decodeSubtitle(await fs.readFile(sidecar.file))));
          try {
            await run(this.o.tools!.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', src, '-f', 'webvtt', '-y', tmp], { timeoutMs: 60_000 });
          } finally {
            await fs.rm(src, { force: true });
          }
          await fs.writeFile(tmp, placeNotes(await fs.readFile(tmp, 'utf8')));
        } else await run(this.o.tools!.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', ep.absPath, '-map', `0:${streamIndex}`, '-f', 'webvtt', '-y', tmp], { timeoutMs: 60_000 });
        await fs.rename(tmp, out);
        return out;
      })().finally(() => this.subJobs.delete(out));
      this.subJobs.set(out, p);
    }
    return p.catch((e: Error) => {
      throw new HttpError(500, 'SUBTITLE_FAILED', `No se pudieron extraer los subtítulos: ${e.message.slice(0, 120)}`);
    });
  }

  private startReaper(): void {
    if (this.reaper || this.closed) return;
    this.reaper = setInterval(() => {
      this.sweepOrphans();
      if (this.jobs.size === 0 && this.reaper) {
        clearInterval(this.reaper);
        this.reaper = null;
      }
    }, 10_000);
    this.reaper.unref();
  }

  /** Cancela los trabajos que nadie sondea. Devuelve cuántos canceló (para tests y diagnóstico). */
  sweepOrphans(): number {
    const now = this.now();
    let n = 0;
    for (const job of [...this.jobs.values()]) {
      if (job.state === 'failed' || job.cancelled) continue;
      const idle = now - job.lastInterestAt;
      if (job.state === 'queued' && idle > QUEUED_ORPHAN_MS) {
        const i = this.queue.indexOf(job);
        if (i >= 0) this.queue.splice(i, 1);
        this.jobs.delete(job.key);
        job.cancelled = true;
        job.resolveDone();
        this.cancelledJobs++;
        this.o.log?.('info', `Preparación en cola cancelada (${job.plan.mode}): ningún reproductor la esperaba`, { episode: job.episodeId });
        n++;
      } else if (job.state === 'running' && idle > RUNNING_ORPHAN_MS) {
        job.cancelled = true;
        job.child?.kill('SIGTERM');
        n++;
      }
    }
    return n;
  }

  /** Trabajos de preparación en curso o en cola (para el panel Streaming Health). */
  jobList(): Array<{ episodeId: string; mode: PlaybackMode; state: 'queued' | 'running'; progress: number | null; speed: number | null; startedAt: number | null }> {
    return [...this.jobs.values()].filter((j) => j.state !== 'failed' && !j.cancelled).map((j) => ({ episodeId: j.episodeId, mode: j.plan.mode, state: j.state as 'queued' | 'running', progress: j.progress, speed: j.speed, startedAt: j.startedAt }));
  }

  /** Para tests y apagado: espera a que acabe la cola o cancela los procesos. */
  async idle(): Promise<void> {
    while (this.running.size || this.queue.length) await Promise.all([...this.running, ...this.queue].map((j) => j.done));
  }

  shutdown(): void {
    this.closed = true;
    if (this.reaper) clearInterval(this.reaper);
    this.reaper = null;
    for (const j of this.running) j.child?.kill('SIGKILL');
  }

  stats(): { running: number; queued: number; cancelled: number } {
    return { running: this.running.size, queued: this.queue.length, cancelled: this.cancelledJobs };
  }
}
