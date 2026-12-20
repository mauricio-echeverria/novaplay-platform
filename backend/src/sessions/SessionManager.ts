import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';
import type { SessionDto, SessionsSnapshot, SessionsSummary, SessionState, StreamDto, DeviceKind } from '../contracts/admin.js';
import type { Db } from '../persistence/db.js';
import { PLAYBACK_ID_PATTERN } from '../streaming/StreamStats.js';
import { parseUserAgent } from './userAgent.js';

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface EpisodeInfo {
  /** true si es una película. */
  movie?: true;
  seriesId: string;
  seriesName: string;
  season: number;
  number: number;
  title: string;
  posterUrl: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  nominalBitrate: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
}

export interface SessionManagerOptions {
  db: Db;
  lookup: (episodeId: string) => (EpisodeInfo & { id: string }) | undefined;
  /** Segundos sin latido para dar la pestaña por desconectada. */
  timeoutSeconds?: number;
  /** Segundos sin latido para marcarla inactiva (antes de desconectarla). */
  idleSeconds?: number;
  now?: () => number;
  onEvent?: (type: string, detail: Record<string, unknown>) => void;
  maxSessions?: number;
}

type PlayState = 'playing' | 'paused' | 'buffering';
type PlaybackEventType = 'play' | 'pause' | 'resume' | 'buffer' | 'seek' | 'error' | 'finish' | 'stop' | 'reconnect' | 'startup';
const EVENT_TYPES = new Set<PlaybackEventType>(['play', 'pause', 'resume', 'buffer', 'seek', 'error', 'finish', 'stop', 'reconnect', 'startup']);

interface Device {
  id: string;
  customName: string | null;
  firstSeen: number;
  lastSeen: number;
  ip: string;
  userAgent: string;
  type: DeviceKind;
  browser: string;
  os: string;
}

interface Session {
  id: string;
  deviceId: string;
  ip: string;
  connectedAt: number;
  lastSeen: number;
  page: string;
  visible: boolean;
  playbackId: string | null;
  disconnected: boolean;
}

interface Playback {
  id: string;
  sessionId: string;
  deviceId: string;
  ep: EpisodeInfo & { id: string };
  startedAt: number;
  lastAt: number;
  state: PlayState;
  position: number;
  duration: number | null;
  lastPos: number | null;
  lastPosAt: number;
  watched: number;
  maxPosition: number;
  bytes: number;
  tickBytes: number;
  tickAt: number;
  observedBps: number | null;
  bufferEvents: number;
  errors: number;
  /** Milisegundos desde que el reproductor pidió el contenido hasta el primer fotograma (medido en el cliente). */
  startupMs: number | null;
  reconnects: number;
  /** Peticiones HTTP de esta reproducción canceladas por el cliente (seeks, cierre): normales. */
  cancelled: number;
  mode: string | null;
  completed: boolean;
  ended: boolean;
  dirty: boolean;
}

export interface HeartbeatInput {
  deviceId: string;
  sessionId: string;
  page: string;
  visible: boolean;
  playback?: { playbackId: string; episodeId: string; state: PlayState | 'ended'; position: number; duration: number | null };
}

export interface PlaybackEventInput {
  deviceId: string;
  sessionId: string;
  playbackId: string;
  episodeId: string;
  type: PlaybackEventType;
  position: number;
  duration: number | null;
  message?: string;
  /** Valor numérico opcional (startup: ms; reconnect: nº de intento). */
  value?: number;
}

export interface ClientCtx {
  ip: string;
  userAgent: string | undefined;
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7 ? v : null);

/** Valida el cuerpo de un latido (nunca confía en el cliente). */
export function parseHeartbeat(body: unknown): HeartbeatInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const deviceId = str(b.deviceId, 64);
  const sessionId = str(b.sessionId, 64);
  if (!deviceId || !ID_RE.test(deviceId) || !sessionId || !ID_RE.test(sessionId)) throw new HttpError(400, 'INVALID_INPUT', 'Identificadores de dispositivo/sesión inválidos.');
  const page = (str(b.page, 200) ?? '/').split('?')[0]!.slice(0, 120) || '/';
  const out: HeartbeatInput = { deviceId, sessionId, page, visible: b.visible !== false };
  if (b.playback && typeof b.playback === 'object') {
    const p = b.playback as Record<string, unknown>;
    const playbackId = str(p.playbackId, 40);
    const episodeId = str(p.episodeId, 64);
    const state = p.state;
    const position = num(p.position);
    if (!playbackId || !PLAYBACK_ID_PATTERN.test(playbackId) || !episodeId || !ID_RE.test(episodeId) || position === null) throw new HttpError(400, 'INVALID_INPUT', 'Datos de reproducción inválidos.');
    if (state !== 'playing' && state !== 'paused' && state !== 'buffering' && state !== 'ended') throw new HttpError(400, 'INVALID_INPUT', 'Estado de reproducción inválido.');
    out.playback = { playbackId, episodeId, state, position, duration: num(p.duration) };
  }
  return out;
}

export function parsePlaybackEvent(body: unknown): PlaybackEventInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const deviceId = str(b.deviceId, 64);
  const sessionId = str(b.sessionId, 64);
  const playbackId = str(b.playbackId, 40);
  const episodeId = str(b.episodeId, 64);
  const type = b.type as PlaybackEventType;
  const position = num(b.position);
  if (!deviceId || !ID_RE.test(deviceId) || !sessionId || !ID_RE.test(sessionId) || !playbackId || !PLAYBACK_ID_PATTERN.test(playbackId) || !episodeId || !ID_RE.test(episodeId)) {
    throw new HttpError(400, 'INVALID_INPUT', 'Identificadores inválidos.');
  }
  if (!EVENT_TYPES.has(type)) throw new HttpError(400, 'INVALID_INPUT', 'Tipo de evento inválido.');
  if (position === null) throw new HttpError(400, 'INVALID_INPUT', 'Posición inválida.');
  return { deviceId, sessionId, playbackId, episodeId, type, position, duration: num(b.duration), message: str(b.message, 200) ?? undefined, value: num(b.value) ?? undefined };
}

/**
 * Gestor de dispositivos, pestañas (sesiones) y reproducciones.
 * - deviceId: aleatorio y persistente en el navegador (no identifica a una persona).
 * - sessionId: por pestaña. playbackId: por reproducción de un episodio (opaco; viaja como ?pb= al streaming).
 * Los peticiones HTTP Range NO crean sesiones: solo atribuyen bytes a un playbackId ya existente.
 */
export class SessionManager {
  private readonly devices = new Map<string, Device>();
  private readonly sessions = new Map<string, Session>();
  private readonly playbacks = new Map<string, Playback>();
  private readonly byIdCache = new Map<string, string>();
  private events: Array<[number, string, string | null, string | null, string | null, string | null, string | null, string | null]> = [];
  private peak = 0;
  private readonly modes = new Map<string, string>();
  private lastSweep: number;
  private readonly timeoutMs: number;
  private readonly idleMs: number;
  private readonly now: () => number;
  private readonly maxSessions: number;

  private profileLookup: (deviceId: string) => { id: string; name: string } | null = () => null;
  setProfileLookup(fn: (deviceId: string) => { id: string; name: string } | null): void {
    this.profileLookup = fn;
  }

  constructor(private readonly opts: SessionManagerOptions) {
    this.timeoutMs = (opts.timeoutSeconds ?? 60) * 1000;
    this.idleMs = Math.min(this.timeoutMs - 5000, (opts.idleSeconds ?? 35) * 1000);
    this.now = opts.now ?? Date.now;
    this.maxSessions = opts.maxSessions ?? 500;
    this.lastSweep = this.now();
    for (const r of opts.db.all<{ device_id: string; custom_name: string | null }>('SELECT device_id, custom_name FROM devices WHERE custom_name IS NOT NULL')) {
      this.byIdCache.set(r.device_id, r.custom_name!);
    }
  }

  get lastSweepAt(): number {
    return this.lastSweep;
  }

  // ── entrada ──────────────────────────────────────────────────────────────
  private touchDevice(deviceId: string, ctx: ClientCtx, now: number): Device {
    let d = this.devices.get(deviceId);
    if (!d) {
      if (this.devices.size >= 1000) throw new HttpError(429, 'TOO_MANY_DEVICES', 'Demasiados dispositivos.');
      const ua = parseUserAgent(ctx.userAgent);
      d = { id: deviceId, customName: this.byIdCache.get(deviceId) ?? null, firstSeen: now, lastSeen: now, ip: ctx.ip, userAgent: (ctx.userAgent ?? '').slice(0, 300), type: ua.type, browser: ua.browser, os: ua.os };
      this.devices.set(deviceId, d);
      this.persistDevice(d);
    } else {
      d.lastSeen = now;
      if (d.ip !== ctx.ip || (ctx.userAgent && d.userAgent !== ctx.userAgent.slice(0, 300))) {
        const ua = parseUserAgent(ctx.userAgent ?? d.userAgent);
        Object.assign(d, { ip: ctx.ip, userAgent: (ctx.userAgent ?? d.userAgent).slice(0, 300), type: ua.type, browser: ua.browser, os: ua.os });
        this.persistDevice(d);
      }
    }
    return d;
  }

  private persistDevice(d: Device): void {
    try {
      this.opts.db.run(
        `INSERT INTO devices (device_id, custom_name, first_seen, last_seen, ip, user_agent, device_type, browser, os) VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(device_id) DO UPDATE SET last_seen=excluded.last_seen, ip=excluded.ip, user_agent=excluded.user_agent, device_type=excluded.device_type, browser=excluded.browser, os=excluded.os`,
        d.id, d.customName, d.firstSeen, d.lastSeen, d.ip, d.userAgent, d.type, d.browser, d.os,
      );
    } catch {
      /* best-effort */
    }
  }

  private touchSession(input: { deviceId: string; sessionId: string; page?: string; visible?: boolean }, ctx: ClientCtx, now: number): Session {
    const device = this.touchDevice(input.deviceId, ctx, now);
    let s = this.sessions.get(input.sessionId);
    if (s && s.deviceId !== input.deviceId) throw new HttpError(400, 'INVALID_INPUT', 'La sesión pertenece a otro dispositivo.');
    if (!s) {
      if (this.sessions.size >= this.maxSessions) throw new HttpError(429, 'TOO_MANY_SESSIONS', 'Demasiadas sesiones activas.');
      s = { id: input.sessionId, deviceId: input.deviceId, ip: ctx.ip, connectedAt: now, lastSeen: now, page: input.page ?? '/', visible: input.visible !== false, playbackId: null, disconnected: false };
      this.sessions.set(s.id, s);
      this.emit('connect', s, null, null, { device: device.type });
    } else if (s.disconnected) {
      s.disconnected = false; // reconexión de la misma pestaña tras un corte
      this.emit('connect', s, null, null, { reconnect: true });
    }
    s.lastSeen = now;
    s.ip = ctx.ip;
    if (input.page !== undefined) s.page = input.page;
    if (input.visible !== undefined) s.visible = input.visible;
    return s;
  }

  private emit(type: string, s: Pick<Session, 'id' | 'deviceId'>, pb: Playback | null, extra: string | null, detail: Record<string, unknown> | null): void {
    this.events.push([this.now(), type, s.deviceId, s.id, pb?.id ?? null, pb?.ep.seriesId ?? null, pb?.ep.id ?? null, detail ? JSON.stringify(detail) : extra]);
    if (this.events.length > 5000) this.events.splice(0, this.events.length - 5000);
    this.opts.onEvent?.(type, { deviceId: s.deviceId, ...(detail ?? {}) });
  }

  private ensurePlayback(s: Session, playbackId: string, episodeId: string, now: number, duration: number | null): Playback {
    let pb = this.playbacks.get(playbackId);
    if (pb) {
      if (pb.sessionId !== s.id) throw new HttpError(400, 'INVALID_INPUT', 'La reproducción pertenece a otra sesión.');
      return pb;
    }
    const ep = this.opts.lookup(episodeId);
    if (!ep) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    const prev = s.playbackId ? this.playbacks.get(s.playbackId) : undefined;
    if (prev && !prev.ended) {
      this.emit('episode', s, prev, null, { from: prev.ep.id, to: ep.id });
      this.endPlayback(prev, 'replaced', now, s);
    }
    pb = {
      id: playbackId, sessionId: s.id, deviceId: s.deviceId, ep, startedAt: now, lastAt: now, state: 'paused', position: 0,
      duration: duration ?? ep.durationSeconds, lastPos: null, lastPosAt: now, watched: 0, maxPosition: 0, bytes: 0, tickBytes: 0, tickAt: now,
      observedBps: null, bufferEvents: 0, errors: 0, startupMs: null, reconnects: 0, cancelled: 0, mode: this.modes.get(playbackId) ?? null, completed: false, ended: false, dirty: true,
    };
    this.playbacks.set(playbackId, pb);
    s.playbackId = playbackId;
    this.opts.db.run(
      'INSERT OR IGNORE INTO playbacks (playback_id, device_id, session_id, series_id, episode_id, started_at, last_at, duration_s) VALUES (?,?,?,?,?,?,?,?)',
      pb.id, pb.deviceId, pb.sessionId, ep.seriesId, ep.id, now, now, pb.duration,
    );
    return pb;
  }

  /** El tiempo visto solo avanza si la posición avanzó de forma coherente con el reloj (excluye pausas y saltos). */
  private applyPosition(pb: Playback, position: number, state: PlayState | 'ended', now: number): void {
    if (pb.state === 'playing' && pb.lastPos !== null) {
      const dPos = position - pb.lastPos;
      const dWall = (now - pb.lastPosAt) / 1000;
      if (dPos > 0 && dPos <= dWall * 1.6 + 1) pb.watched += dPos;
    }
    pb.lastPos = position;
    pb.lastPosAt = now;
    pb.position = position;
    pb.maxPosition = Math.max(pb.maxPosition, position);
    if (pb.duration) pb.watched = Math.min(pb.watched, pb.duration);
    if (state !== 'ended') pb.state = state;
    pb.lastAt = now;
    pb.dirty = true;
  }

  heartbeat(input: HeartbeatInput, ctx: ClientCtx): void {
    const now = this.now();
    const s = this.touchSession(input, ctx, now);
    const p = input.playback;
    if (!p) {
      const cur = s.playbackId ? this.playbacks.get(s.playbackId) : undefined;
      if (cur && !cur.ended) this.endPlayback(cur, 'left-player', now, s);
      return;
    }
    const pb = this.ensurePlayback(s, p.playbackId, p.episodeId, now, p.duration);
    if (pb.ended) return;
    if (p.duration) pb.duration = p.duration;
    this.applyPosition(pb, p.position, p.state, now);
    if (p.state === 'ended') {
      pb.completed = true;
      this.endPlayback(pb, 'finished', now, s);
    }
    this.trackPeak();
  }

  playbackEvent(input: PlaybackEventInput, ctx: ClientCtx): void {
    const now = this.now();
    const s = this.touchSession(input, ctx, now);
    const pb = this.ensurePlayback(s, input.playbackId, input.episodeId, now, input.duration);
    if (pb.ended) return;
    if (input.duration) pb.duration = input.duration;
    const t = input.type;
    const nextState: PlayState | 'ended' = t === 'play' || t === 'resume' ? 'playing' : t === 'pause' ? 'paused' : t === 'buffer' ? 'buffering' : t === 'finish' ? 'ended' : pb.state;
    if (t === 'seek') {
      // El salto no cuenta como tiempo visto: se reinicia el punto de referencia.
      pb.lastPos = input.position;
      pb.lastPosAt = now;
      pb.position = input.position;
      pb.maxPosition = Math.max(pb.maxPosition, input.position);
    } else if (t !== 'error') {
      this.applyPosition(pb, input.position, nextState, now);
    }
    if (t === 'buffer') pb.bufferEvents++;
    if (t === 'error') {
      pb.errors++;
      pb.dirty = true;
    }
    if (t === 'reconnect') {
      pb.reconnects++;
      pb.dirty = true;
    }
    if (t === 'startup' && input.value !== undefined && pb.startupMs === null) {
      pb.startupMs = Math.round(input.value);
      pb.dirty = true;
    }
    if (t !== 'seek') this.emit(t === 'stop' ? 'disconnect-player' : t, s, pb, input.message ?? null, t === 'error' ? { message: input.message ?? null, episodeId: input.episodeId, playbackId: input.playbackId } : t === 'reconnect' || t === 'startup' ? { message: input.message ?? null, value: input.value ?? null, episodeId: input.episodeId, playbackId: input.playbackId } : null);
    if (t === 'finish') {
      pb.completed = true;
      this.endPlayback(pb, 'finished', now, s);
    } else if (t === 'stop') {
      this.endPlayback(pb, 'stopped', now, s);
    }
    this.trackPeak();
  }

  private endPlayback(pb: Playback, reason: string, now: number, _s?: unknown): void {
    if (pb.ended) return;
    pb.ended = true;
    pb.lastAt = now;
    if (reason === 'finished') pb.completed = true;
    this.persistPlayback(pb, reason, now);
  }

  private persistPlayback(pb: Playback, reason: string | null, endedAt: number | null): void {
    try {
      this.opts.db.run(
        `UPDATE playbacks SET last_at=?, ended_at=?, watched_s=?, duration_s=?, max_position=?, bytes=?, buffer_events=?, errors=?, completed=?, end_reason=COALESCE(?, end_reason), startup_ms=?, reconnects=?, cancelled_requests=?, mode=COALESCE(?, mode) WHERE playback_id=?`,
        pb.lastAt, endedAt, Math.round(pb.watched * 10) / 10, pb.duration, pb.maxPosition, pb.bytes, pb.bufferEvents, pb.errors, pb.completed ? 1 : 0, reason, pb.startupMs, pb.reconnects, pb.cancelled, pb.mode, pb.id,
      );
      pb.dirty = false;
    } catch {
      /* best-effort */
    }
  }

  /** Bytes entregados por /api/stream a un playbackId conocido (desconocidos se ignoran: no crean estado). */
  /** Modo de reproducción (direct/remux/…) con el que se sirve esta reproducción. Se recuerda aunque aún no exista el registro. */
  setMode(playbackId: string, mode: string): void {
    if (this.modes.size > 500) this.modes.delete(this.modes.keys().next().value as string);
    this.modes.set(playbackId, mode);
    const pb = this.playbacks.get(playbackId);
    if (pb && pb.mode !== mode) {
      pb.mode = mode;
      pb.dirty = true;
    }
  }

  /** Resultado de una petición HTTP atribuible a una reproducción (cancelación normal o error real de servidor). */
  recordRequestOutcome(playbackId: string, outcome: 'cancelled' | 'error'): void {
    const pb = this.playbacks.get(playbackId);
    if (!pb || pb.ended) return;
    if (outcome === 'cancelled') pb.cancelled++;
    pb.dirty = true;
  }

  recordBytes(playbackId: string, bytes: number): void {
    const pb = this.playbacks.get(playbackId);
    if (pb && !pb.ended) pb.bytes += bytes;
  }

  private trackPeak(): void {
    const n = this.concurrentPlaybacks();
    if (n > this.peak) this.peak = n;
  }

  concurrentPlaybacks(): number {
    let n = 0;
    for (const pb of this.playbacks.values()) if (!pb.ended && (pb.state === 'playing' || pb.state === 'buffering') && this.sessionState(this.sessions.get(pb.sessionId), this.now()) !== 'disconnected') n++;
    return n;
  }

  // ── mantenimiento ────────────────────────────────────────────────────────
  /** Cada ~5 s: velocidad observada, desconexión por inactividad y volcado por lotes. */
  tick(): void {
    const now = this.now();
    for (const pb of this.playbacks.values()) {
      if (pb.ended) continue;
      const dt = (now - pb.tickAt) / 1000;
      if (dt >= 1) {
        pb.observedBps = pb.bytes === pb.tickBytes ? 0 : (pb.bytes - pb.tickBytes) / dt;
        pb.tickBytes = pb.bytes;
        pb.tickAt = now;
      }
    }
    this.sweep(now);
    this.trackPeak();
  }

  sweep(now = this.now()): void {
    this.lastSweep = now;
    for (const s of this.sessions.values()) {
      const age = now - s.lastSeen;
      if (age > this.timeoutMs && !s.disconnected) {
        s.disconnected = true;
        const pb = s.playbackId ? this.playbacks.get(s.playbackId) : undefined;
        if (pb && !pb.ended) this.endPlayback(pb, 'timeout', now, s);
        this.emit('disconnect', s, pb ?? null, null, { reason: 'timeout' });
      }
      if (age > 10 * 60_000) this.sessions.delete(s.id);
    }
    for (const [id, pb] of this.playbacks) {
      if (pb.ended && now - pb.lastAt > 60_000) this.playbacks.delete(id);
    }
    for (const [id, d] of this.devices) if (now - d.lastSeen > 3_600_000) this.devices.delete(id);
  }

  /** Persiste eventos pendientes y reproducciones modificadas en una sola transacción. */
  flush(): void {
    const evs = this.events;
    this.events = [];
    const dirty = [...this.playbacks.values()].filter((p) => p.dirty && !p.ended);
    if (evs.length === 0 && dirty.length === 0) return;
    try {
      this.opts.db.transaction(() => {
        for (const e of evs) this.opts.db.run('INSERT INTO events (ts, type, device_id, session_id, playback_id, series_id, episode_id, detail) VALUES (?,?,?,?,?,?,?,?)', ...e);
        for (const pb of dirty) this.persistPlayback(pb, null, null);
      });
    } catch {
      /* los eventos perdidos no deben afectar a la reproducción */
    }
  }

  // ── consulta ─────────────────────────────────────────────────────────────
  private sessionState(s: Session | undefined, now: number): SessionState {
    if (!s) return 'disconnected';
    const age = now - s.lastSeen;
    if (s.disconnected || age > this.timeoutMs) return 'disconnected';
    const pb = s.playbackId ? this.playbacks.get(s.playbackId) : undefined;
    const base: SessionState = pb && !pb.ended ? pb.state : 'browsing';
    if (age > this.idleMs) return 'idle';
    if (base === 'browsing' && !s.visible) return 'idle';
    return base;
  }

  deviceName(d: Device | undefined): string {
    if (!d) return 'Dispositivo';
    return d.customName ?? `${d.browser} · ${d.os}`;
  }

  renameDevice(deviceId: string, name: string | null): boolean {
    const clean = name === null ? null : name.trim().slice(0, 40);
    if (clean !== null && clean.length === 0) return this.renameDevice(deviceId, null);
    const d = this.devices.get(deviceId);
    const known = d ?? this.opts.db.get('SELECT device_id FROM devices WHERE device_id = ?', deviceId);
    if (!known) return false;
    if (d) d.customName = clean;
    if (clean === null) this.byIdCache.delete(deviceId);
    else this.byIdCache.set(deviceId, clean);
    this.opts.db.run('UPDATE devices SET custom_name = ? WHERE device_id = ?', clean, deviceId);
    return true;
  }

  snapshot(): SessionsSnapshot {
    const now = this.now();
    const sessions: SessionDto[] = [];
    const streams: StreamDto[] = [];
    const sum: SessionsSummary = { devices: 0, sessions: 0, playing: 0, paused: 0, buffering: 0, browsing: 0, idle: 0, attributableBps: 0, peakConcurrentPlaybacks: this.peak, concurrentPlaybacks: 0 };
    const activeDevices = new Set<string>();
    for (const s of this.sessions.values()) {
      const state = this.sessionState(s, now);
      const d = this.devices.get(s.deviceId);
      const dto: SessionDto = {
        id: s.id, deviceId: s.deviceId, deviceName: this.deviceName(d), customName: d?.customName ?? null, deviceType: d?.type ?? 'unknown',
        browser: d?.browser ?? '', os: d?.os ?? '', ip: s.ip, connectedAt: s.connectedAt, lastSeen: s.lastSeen, page: s.page, state, playbackId: s.playbackId,
        profile: this.profileLookup(s.deviceId),
      };
      sessions.push(dto);
      if (state === 'disconnected') continue;
      sum.sessions++;
      activeDevices.add(s.deviceId);
      if (state === 'playing') sum.playing++;
      else if (state === 'paused') sum.paused++;
      else if (state === 'buffering') sum.buffering++;
      else if (state === 'idle') sum.idle++;
      else sum.browsing++;
      const pb = s.playbackId ? this.playbacks.get(s.playbackId) : undefined;
      if (pb && !pb.ended) {
        sum.attributableBps += pb.observedBps ?? 0;
        streams.push({
          profile: dto.profile,
          playbackId: pb.id, sessionId: s.id, deviceId: s.deviceId, deviceName: dto.deviceName, deviceType: dto.deviceType, ip: s.ip,
          kind: pb.ep.movie ? 'movie' : 'series', seriesId: pb.ep.seriesId, seriesName: pb.ep.seriesName, episodeId: pb.ep.id, season: pb.ep.season, number: pb.ep.number, episodeTitle: pb.ep.title,
          posterUrl: pb.ep.posterUrl, thumbnailUrl: pb.ep.thumbnailUrl, state: state === 'idle' ? 'idle' : pb.state,
          positionSeconds: pb.position, durationSeconds: pb.duration, percent: pb.duration ? Math.min(100, (pb.position / pb.duration) * 100) : null,
          startedAt: pb.startedAt, lastActivity: s.lastSeen, watchedSeconds: pb.watched, bufferEvents: pb.bufferEvents, errors: pb.errors,
          bytes: pb.bytes, startupMs: pb.startupMs, reconnects: pb.reconnects, cancelledRequests: pb.cancelled, observedBps: pb.observedBps, nominalBitrate: pb.ep.nominalBitrate, width: pb.ep.width, height: pb.ep.height,
          videoCodec: pb.ep.videoCodec, audioCodec: pb.ep.audioCodec, container: pb.ep.container, directPlay: this.modes.has(pb.id) ? this.modes.get(pb.id) === 'direct' : pb.bytes > 0 ? true : null, mode: this.modes.get(pb.id) ?? null,
        });
      }
    }
    sum.devices = activeDevices.size;
    sum.concurrentPlaybacks = sum.playing + sum.buffering;
    sessions.sort((a, b) => b.lastSeen - a.lastSeen);
    streams.sort((a, b) => b.lastActivity - a.lastActivity);
    return { summary: sum, sessions, streams };
  }

  /** Reproducciones en curso (para priorizar el streaming sobre trabajos pesados). */
  activePlaybackCount(): number {
    return this.concurrentPlaybacks();
  }

  knownDevices(): Array<{ id: string; name: string; customName: string | null; type: string; browser: string; os: string; ip: string; lastSeen: number }> {
    const rows = this.opts.db.all<{ device_id: string; custom_name: string | null; last_seen: number; ip: string; device_type: string; browser: string; os: string }>(
      'SELECT device_id, custom_name, last_seen, ip, device_type, browser, os FROM devices ORDER BY last_seen DESC LIMIT 100',
    );
    return rows.map((r) => ({ id: r.device_id, customName: r.custom_name, name: r.custom_name ?? `${r.browser} · ${r.os}`, type: r.device_type, browser: r.browser, os: r.os, ip: r.ip, lastSeen: r.last_seen }));
  }

  /** Cierre ordenado: finaliza reproducciones activas y vuelca todo. */
  shutdown(): void {
    const now = this.now();
    for (const pb of this.playbacks.values()) if (!pb.ended) this.endPlayback(pb, 'server-shutdown', now, { id: pb.sessionId, deviceId: pb.deviceId });
    this.flush();
  }

  newId(): string {
    return randomUUID().replace(/-/g, '');
  }
}
