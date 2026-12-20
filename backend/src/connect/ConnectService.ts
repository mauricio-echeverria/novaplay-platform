import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { HttpError } from '../errors.js';
import type { Db } from '../persistence/db.js';
import type { ProfileCtx, ProfileService } from '../profiles/ProfileService.js';
import { parseUserAgent } from '../sessions/userAgent.js';
import type { AdminConnectSnapshot, CommandResult, ConnectDeviceDto, ConnectDeviceKind, ConnectEvent, PairLookup, PairStartResponse, PairStatus, PairStatusResponse, PlayerSnapshot } from '../contracts/connect.js';
import { requiredCap, sanitizeSnapshot, validateCommand } from './validate.js';

export const PAIR_TTL_MS = 5 * 60_000;
const MAX_PENDING = 20;
const LOOKUP_FAILS = 5;
const LOOKUP_LOCK_MS = 5 * 60_000;
const GLOBAL_FAILS = 40;
const ONLINE_MS = 45_000;
const ACK_TIMEOUT_MS = 5_000;
/** «open» solo se confirma cuando el vídeo arranca de verdad (puede tardar si NovaPlay prepara el formato). */
const OPEN_ACK_TIMEOUT_MS = 30_000;
const CMD_TTL_MS = 15_000;
const TICKET_TTL_MS = 30_000;
const MAX_DEVICES_PER_PROFILE = 8;

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const b64 = (n: number) => randomBytes(n).toString('base64url');

interface PairReq {
  id: string; tokenHash: string; code: string; pollHash: string; ip: string; deviceName: string; kind: ConnectDeviceKind;
  status: PairStatus; createdAt: number; expiresAt: number; grant?: NonNullable<PairStatusResponse['grant']>; endedAt?: number;
}
export interface DeviceRow { id: string; profile_id: string; name: string; kind: string; token_hash: string; created_at: number; last_seen: number; revoked_at: number | null; preferred: number }
interface Pending { resolve: (r: CommandResult) => void; timer: NodeJS.Timeout }
interface Live { res: Response; lastSeen: number; seq: number; player: PlayerSnapshot | null; pending: Map<string, Pending> }

export interface ConnectDeps {
  db: Db;
  profiles: ProfileService;
  now?: () => number;
  audit: (ip: string, action: string, ok: boolean, target?: string, detail?: string) => void;
  log?: (level: 'info' | 'warn', msg: string, ctx?: Record<string, unknown>) => void;
  /** Valida el contenido de «open»: existe y está disponible. Sin esta función no se comprueba (pruebas unitarias). */
  contentStatus?: (episodeId: string) => 'ok' | 'missing' | 'unavailable';
}

/**
 * NovaPlay Connect: emparejamiento por QR/código y control remoto sobre SSE + POST (sin dependencias nuevas).
 * El QR solo lleva un token de un solo uso de 5 min; la credencial permanente (token de dispositivo) viaja una única vez,
 * por la respuesta de `status` del propio televisor, tras la aprobación explícita del celular con la sesión del perfil.
 */
export class ConnectService {
  private readonly now: () => number;
  private readonly pairs = new Map<string, PairReq>();
  private readonly lookupFails = new Map<string, { n: number; until: number; at: number }>();
  private globalFails: number[] = [];
  private readonly tickets = new Map<string, { kind: 'device' | 'controller'; id: string; exp: number }>();
  private readonly live = new Map<string, Live>();
  private readonly controllers = new Map<string, Set<Response>>();
  private readonly seen = new Map<string, { at: number; result: Promise<CommandResult> }>();
  private pinger: NodeJS.Timeout | null = null;

  constructor(private readonly d: ConnectDeps) {
    this.now = d.now ?? Date.now;
  }

  // ── emparejamiento ──────────────────────────────────────────────────────────
  private expire(r: PairReq): void {
    if (r.expiresAt <= this.now() && (r.status === 'waiting' || r.status === 'authorizing')) this.close(r, 'expired');
  }
  private close(r: PairReq, status: PairStatus): void {
    r.status = status;
    r.endedAt = this.now();
    r.tokenHash = ''; r.code = ''; // token y código dejan de existir al cerrar la solicitud
  }
  private find(id: string): PairReq {
    const r = this.pairs.get(id);
    if (!r) throw new HttpError(404, 'PAIR_NOT_FOUND', 'Solicitud de vinculación no encontrada.');
    this.expire(r);
    return r;
  }
  private open(r: PairReq): PairReq {
    if (r.status === 'expired') throw new HttpError(410, 'PAIR_EXPIRED', 'El código ha expirado. Genera uno nuevo en el televisor.');
    if (r.status !== 'waiting' && r.status !== 'authorizing') throw new HttpError(409, 'PAIR_CLOSED', 'Esta solicitud ya no está disponible.');
    return r;
  }

  start(ip: string, userAgent: string | undefined, deviceName?: unknown): PairStartResponse {
    this.sweep();
    const active = [...this.pairs.values()].filter((r) => r.status === 'waiting' || r.status === 'authorizing').length;
    if (active >= MAX_PENDING) throw new HttpError(429, 'TOO_MANY_PAIRINGS', 'Hay demasiadas vinculaciones pendientes. Inténtalo en unos minutos.');
    const ua = parseUserAgent(userAgent);
    const id = randomBytes(8).toString('hex');
    const token = b64(24);
    const pollSecret = b64(24);
    let code = '';
    do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    while ([...this.pairs.values()].some((r) => r.code === code));
    const name = this.cleanName(deviceName) ?? (ua.type === 'tv' ? `Televisor (${ua.browser})` : `${ua.browser} · ${ua.os}`);
    const t = this.now();
    this.pairs.set(id, { id, tokenHash: sha(token), code, pollHash: sha(pollSecret), ip, deviceName: name, kind: ua.type, status: 'waiting', createdAt: t, expiresAt: t + PAIR_TTL_MS });
    this.d.audit(ip, 'connect.pair.start', true, id);
    return { id, pollSecret, token, code, expiresAt: t + PAIR_TTL_MS };
  }

  /** Busca por token del QR o por código de 6 dígitos. Los intentos fallidos se limitan por IP y globalmente. */
  lookup(ip: string, input: { token?: unknown; code?: unknown }): PairLookup {
    const t = this.now();
    const f = this.lookupFails.get(ip);
    this.globalFails = this.globalFails.filter((x) => t - x < LOOKUP_LOCK_MS);
    if ((f && f.until > t) || this.globalFails.length >= GLOBAL_FAILS) {
      this.d.audit(ip, 'connect.pair.lookup', false, undefined, 'bloqueado por exceso de intentos');
      throw new HttpError(429, 'PAIR_LOCKED', 'Demasiados intentos. Espera unos minutos.', { retryAfter: 300 });
    }
    const token = typeof input.token === 'string' && input.token.length >= 20 && input.token.length <= 64 ? sha(input.token) : null;
    const code = typeof input.code === 'string' && /^\d{6}$/.test(input.code) ? input.code : null;
    const hit = token || code ? [...this.pairs.values()].find((r) => (token ? r.tokenHash !== '' && safeEq(r.tokenHash, token) : r.code !== '' && safeEq(r.code, code!))) : undefined;
    if (!hit) {
      const n = (f && t - f.at < LOOKUP_LOCK_MS ? f.n : 0) + 1;
      this.lookupFails.set(ip, { n, at: t, until: n >= LOOKUP_FAILS ? t + LOOKUP_LOCK_MS : 0 });
      this.globalFails.push(t);
      this.d.audit(ip, 'connect.pair.lookup', false, undefined, 'código o token inválido');
      throw new HttpError(404, 'PAIR_NOT_FOUND', 'Código no válido o ya utilizado. Revisa los dígitos o genera uno nuevo en el televisor.');
    }
    this.expire(hit);
    this.open(hit);
    this.lookupFails.delete(ip);
    hit.status = 'authorizing';
    return { id: hit.id, deviceName: hit.deviceName, kind: hit.kind, expiresAt: hit.expiresAt, status: hit.status };
  }

  /** Aprobación explícita desde el celular: exige sesión válida del perfil (que ya pasó su PIN al elegirlo). */
  approve(id: string, ctx: ProfileCtx, ip: string, name?: unknown): void {
    const r = this.open(this.find(id));
    if (r.status !== 'authorizing') throw new HttpError(409, 'PAIR_NOT_OPENED', 'Abre primero la solicitud desde el código o el QR.');
    const count = this.d.db.get<{ n: number }>('SELECT COUNT(*) n FROM paired_devices WHERE profile_id = ? AND revoked_at IS NULL', ctx.profileId)?.n ?? 0;
    if (count >= MAX_DEVICES_PER_PROFILE) throw new HttpError(409, 'TOO_MANY_DEVICES', `Máximo ${MAX_DEVICES_PER_PROFILE} dispositivos por perfil.`);
    const finalName = this.cleanName(name) ?? r.deviceName;
    const deviceId = `pd${randomBytes(8).toString('hex')}`;
    const deviceToken = b64(32);
    const t = this.now();
    this.d.db.run('INSERT INTO paired_devices (id, profile_id, name, kind, token_hash, created_at, last_seen, preferred) VALUES (?,?,?,?,?,?,?,?)', deviceId, ctx.profileId, finalName, r.kind, sha(deviceToken), t, t, count === 0 ? 1 : 0);
    const profileToken = this.d.profiles.issueSession(ctx.profileId, deviceId);
    r.grant = { deviceId, deviceToken, profileToken, profileId: ctx.profileId, name: finalName };
    this.close(r, 'connected');
    this.d.audit(ip, 'connect.pair.approve', true, deviceId, `perfil ${ctx.profileId}`);
    this.d.log?.('info', 'Dispositivo vinculado', { device: deviceId, profile: ctx.profileId });
    this.pushDevices(ctx.profileId);
  }
  reject(id: string, ip: string): void {
    this.close(this.open(this.find(id)), 'rejected');
    this.d.audit(ip, 'connect.pair.reject', true, id);
  }
  cancel(id: string, pollSecret: unknown, ip: string): void {
    const r = this.find(id);
    this.checkPoll(r, pollSecret);
    if (r.status === 'waiting' || r.status === 'authorizing') { this.close(r, 'cancelled'); this.d.audit(ip, 'connect.pair.cancel', true, id); }
  }
  private checkPoll(r: PairReq, secret: unknown): void {
    if (typeof secret !== 'string' || !safeEq(sha(secret), r.pollHash)) throw new HttpError(403, 'PAIR_FORBIDDEN', 'No autorizado para esta solicitud.');
  }
  status(id: string, pollSecret: unknown): PairStatusResponse {
    const r = this.find(id);
    this.checkPoll(r, pollSecret);
    const out: PairStatusResponse = { status: r.status, expiresAt: r.expiresAt };
    if (r.grant) { out.grant = r.grant; delete r.grant; } // entrega única: un segundo sondeo no recibe credenciales (anti-replay)
    return out;
  }
  private sweep(): void {
    const t = this.now();
    for (const [id, r] of this.pairs) { this.expire(r); if (r.endedAt && t - r.endedAt > 120_000) this.pairs.delete(id); }
    for (const [k, v] of this.tickets) if (v.exp <= t) this.tickets.delete(k);
    for (const [k, v] of this.seen) if (t - v.at > 60_000) this.seen.delete(k);
    for (const [k, v] of this.lookupFails) if (t - v.at > LOOKUP_LOCK_MS) this.lookupFails.delete(k);
  }
  pending(): AdminConnectSnapshot['pending'] {
    this.sweep();
    return [...this.pairs.values()].filter((r) => r.status === 'waiting' || r.status === 'authorizing').map((r) => ({ id: r.id, deviceName: r.deviceName, status: r.status, expiresAt: r.expiresAt, ip: r.ip }));
  }

  // ── dispositivos ────────────────────────────────────────────────────────────
  private cleanName(v: unknown): string | null {
    if (typeof v !== 'string') return null;
    const n = v.trim().replace(/\s+/g, ' ');
    return n && n.length <= 40 ? n : null;
  }
  authDevice(token: unknown): DeviceRow | null {
    if (typeof token !== 'string' || token.length < 20 || token.length > 80) return null;
    return this.d.db.get<DeviceRow>('SELECT * FROM paired_devices WHERE token_hash = ? AND revoked_at IS NULL', sha(token)) ?? null;
  }
  private owned(profileId: string, id: string): DeviceRow {
    const row = this.d.db.get<DeviceRow>('SELECT * FROM paired_devices WHERE id = ? AND revoked_at IS NULL', id);
    if (!row || row.profile_id !== profileId) throw new HttpError(404, 'DEVICE_NOT_FOUND', 'Dispositivo no encontrado.');
    return row;
  }
  private dto(r: DeviceRow): ConnectDeviceDto {
    const l = this.live.get(r.id);
    return {
      id: r.id, name: r.name, kind: r.kind as ConnectDeviceKind, profileId: r.profile_id, profileName: this.d.profiles.profileName(r.profile_id),
      createdAt: r.created_at, lastSeen: Math.max(r.last_seen, l?.lastSeen ?? 0), online: !!l && this.now() - l.lastSeen < ONLINE_MS, preferred: r.preferred === 1, player: l?.player ?? null,
    };
  }
  list(profileId: string): ConnectDeviceDto[] {
    return this.d.db.all<DeviceRow>('SELECT * FROM paired_devices WHERE profile_id = ? AND revoked_at IS NULL ORDER BY created_at', profileId).map((r) => this.dto(r));
  }
  rename(profileId: string, id: string, name: unknown): void {
    this.owned(profileId, id);
    const n = this.cleanName(name);
    if (!n) throw new HttpError(400, 'INVALID_NAME', 'El nombre debe tener entre 1 y 40 caracteres.');
    this.d.db.run('UPDATE paired_devices SET name = ? WHERE id = ?', n, id);
    this.pushDevices(profileId);
  }
  setPreferred(profileId: string, id: string): void {
    this.owned(profileId, id);
    this.d.db.transaction(() => {
      this.d.db.run('UPDATE paired_devices SET preferred = 0 WHERE profile_id = ?', profileId);
      this.d.db.run('UPDATE paired_devices SET preferred = 1 WHERE id = ?', id);
    });
    this.pushDevices(profileId);
  }
  /** Desvincula: invalida token de dispositivo y sesión de perfil, y corta la conexión en vivo al instante. */
  unlink(profileId: string, id: string, ip: string, byAdmin = false): void {
    const row = byAdmin ? this.d.db.get<DeviceRow>('SELECT * FROM paired_devices WHERE id = ? AND revoked_at IS NULL', id) : this.owned(profileId, id);
    if (!row) throw new HttpError(404, 'DEVICE_NOT_FOUND', 'Dispositivo no encontrado.');
    this.d.db.run('UPDATE paired_devices SET revoked_at = ?, preferred = 0 WHERE id = ?', this.now(), id);
    this.d.profiles.revokeDevice(id);
    this.kick(id, true);
    this.d.audit(ip, byAdmin ? 'connect.revoke.admin' : 'connect.unlink', true, id);
    this.pushDevices(row.profile_id);
  }

  /** Revoca todos los dispositivos de un perfil (PIN nuevo o perfil archivado). */
  unlinkProfile(profileId: string): void {
    for (const r of this.d.db.all<DeviceRow>('SELECT * FROM paired_devices WHERE profile_id = ? AND revoked_at IS NULL', profileId)) this.unlink(profileId, r.id, 'sistema');
  }

  // ── tiempo real (SSE) ───────────────────────────────────────────────────────
  /** Ticket de 30 s y un solo uso para abrir el SSE (EventSource no admite cabeceras: así el token permanente nunca va en la URL). */
  ticket(kind: 'device' | 'controller', id: string): string {
    const t = b64(18);
    this.tickets.set(sha(t), { kind, id, exp: this.now() + TICKET_TTL_MS });
    return t;
  }
  private redeem(ticket: unknown, kind: 'device' | 'controller'): string {
    const h = typeof ticket === 'string' ? sha(ticket) : '';
    const v = this.tickets.get(h);
    this.tickets.delete(h);
    if (!v || v.kind !== kind || v.exp <= this.now()) throw new HttpError(401, 'TICKET_INVALID', 'Ticket de conexión inválido o vencido.');
    return v.id;
  }
  private sse(res: Response): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
  }
  private send(res: Response, ev: ConnectEvent): void {
    res.write(`data: ${JSON.stringify(ev)}\n\n`);
  }
  private ensurePinger(): void {
    this.pinger ??= setInterval(() => {
      for (const l of this.live.values()) l.res.write(': ping\n\n');
      for (const set of this.controllers.values()) for (const c of set) c.write(': ping\n\n');
      this.sweep();
      for (const [id, l] of this.live) if (this.now() - l.lastSeen > ONLINE_MS * 2) this.kick(id);
    }, 15_000);
    this.pinger.unref();
  }
  attachDevice(ticket: unknown, res: Response): void {
    const id = this.redeem(ticket, 'device');
    const row = this.d.db.get<DeviceRow>('SELECT * FROM paired_devices WHERE id = ? AND revoked_at IS NULL', id);
    if (!row) throw new HttpError(401, 'DEVICE_REVOKED', 'Dispositivo desvinculado.');
    const prev = this.live.get(id);
    prev?.res.end(); // una conexión por dispositivo: la nueva sustituye a la anterior
    const l: Live = { res, lastSeen: this.now(), seq: prev?.seq ?? 0, player: prev?.player ?? null, pending: new Map() };
    this.live.set(id, l);
    this.sse(res);
    this.send(res, { type: 'hello', deviceId: id, serverTime: this.now() });
    this.ensurePinger();
    res.on('close', () => {
      if (this.live.get(id) !== l) return;
      this.live.delete(id);
      for (const p of l.pending.values()) { clearTimeout(p.timer); p.resolve({ status: 'offline', message: 'El dispositivo se desconectó.' }); }
      this.pushDevices(row.profile_id);
    });
    this.pushDevices(row.profile_id);
  }
  attachController(ticket: unknown, res: Response): void {
    const profileId = this.redeem(ticket, 'controller');
    this.sse(res);
    this.send(res, { type: 'hello', serverTime: this.now() });
    this.send(res, { type: 'devices', devices: this.list(profileId) });
    const set = this.controllers.get(profileId) ?? new Set<Response>();
    set.add(res);
    this.controllers.set(profileId, set);
    this.ensurePinger();
    res.on('close', () => { set.delete(res); if (!set.size) this.controllers.delete(profileId); });
  }
  private pushDevices(profileId: string): void {
    const set = this.controllers.get(profileId);
    if (!set?.size) return;
    const ev: ConnectEvent = { type: 'devices', devices: this.list(profileId) };
    for (const c of set) this.send(c, ev);
  }
  /** Corta la conexión en vivo. `revoked` solo cuando el acceso se retiró de verdad: un apagado o un silencio NO deben borrar las credenciales del televisor. */
  private kick(id: string, revoked = false): void {
    const l = this.live.get(id);
    if (!l) return;
    this.live.delete(id);
    if (revoked) { try { this.send(l.res, { type: 'revoked' }); } catch { /* ya cerrada */ } }
    l.res.end();
    for (const p of l.pending.values()) { clearTimeout(p.timer); p.resolve({ status: 'offline', message: 'Dispositivo desvinculado.' }); }
  }
  /** Estado que informa el televisor (también hace de latido). */
  report(row: DeviceRow, raw: unknown): void {
    const l = this.live.get(row.id);
    if (!l) throw new HttpError(409, 'NOT_CONNECTED', 'Abre primero la conexión en vivo.');
    l.lastSeen = this.now();
    l.player = sanitizeSnapshot(raw);
    if (this.now() - row.last_seen > 60_000) this.d.db.run('UPDATE paired_devices SET last_seen = ? WHERE id = ?', this.now(), row.id);
    this.pushDevices(row.profile_id);
  }
  ack(row: DeviceRow, cmdId: unknown, status: unknown, message: unknown): void {
    const l = this.live.get(row.id);
    const p = typeof cmdId === 'string' ? l?.pending.get(cmdId) : undefined;
    if (!l || !p) return; // ack duplicado o tardío: se ignora
    l.pending.delete(cmdId as string);
    clearTimeout(p.timer);
    const msg = typeof message === 'string' ? message.slice(0, 200) : '';
    p.resolve(status === 'ok' ? { status: 'ok' } : status === 'blocked' ? { status: 'blocked', message: msg || 'El televisor necesita que pulses Reproducir.' } : { status: status === 'unsupported' ? 'unsupported' : 'error', message: msg || 'El dispositivo no pudo ejecutar el comando.' });
  }

  /** Valida, autoriza y reenvía un comando; responde cuando el televisor confirma (o agota el tiempo). Duplicados: mismo resultado. */
  command(profileId: string, deviceId: string, body: unknown, ip: string): Promise<CommandResult> {
    this.owned(profileId, deviceId);
    const c = validateCommand(body);
    const key = `${deviceId}:${c.cmdId}`;
    const dup = this.seen.get(key);
    if (dup) return dup.result;
    const result = this.dispatch(deviceId, c, ip);
    this.seen.set(key, { at: this.now(), result });
    return result;
  }
  private dispatch(deviceId: string, c: ReturnType<typeof validateCommand>, ip: string): Promise<CommandResult> {
    const l = this.live.get(deviceId);
    const done = (r: CommandResult) => Promise.resolve(r);
    if (!l || this.now() - l.lastSeen > ONLINE_MS) return done({ status: 'offline', message: 'El dispositivo no está conectado.' });
    const cap = requiredCap(c.type);
    if (cap && !l.player?.caps.includes(cap)) return done({ status: 'unsupported', message: 'El televisor no admite esta acción ahora mismo.', player: l.player });
    if (c.type === 'open' && this.d.contentStatus) {
      const st = this.d.contentStatus(String(c.params.episodeId));
      if (st !== 'ok') return done({ status: 'error', message: st === 'missing' ? 'Ese contenido ya no existe en la biblioteca.' : 'Ese contenido no está disponible (archivo vacío).' });
    }
    if (c.type === 'open' && l.player && l.player.state !== 'idle' && !c.replace) return done({ status: 'busy', message: 'Hay una reproducción en curso en ese dispositivo.', player: l.player });
    if (['play', 'pause', 'seekBy', 'seek', 'stop'].includes(c.type) && (!l.player || l.player.state === 'idle')) return done({ status: 'unsupported', message: 'No hay nada reproduciéndose.', player: l.player });
    const seq = ++l.seq;
    this.d.audit(ip, `connect.cmd.${c.type}`, true, deviceId);
    return new Promise<CommandResult>((resolve) => {
      const timer = setTimeout(() => { l.pending.delete(c.cmdId); resolve({ status: 'timeout', message: 'El dispositivo no confirmó el comando.' }); }, c.type === 'open' ? OPEN_ACK_TIMEOUT_MS : ACK_TIMEOUT_MS);
      l.pending.set(c.cmdId, { resolve, timer });
      this.send(l.res, { type: 'command', cmdId: c.cmdId, seq, command: c.type, params: c.params, expiresAt: this.now() + CMD_TTL_MS });
    });
  }

  // ── Control Center ──────────────────────────────────────────────────────────
  adminSnapshot(): AdminConnectSnapshot {
    const rows = this.d.db.all<DeviceRow>('SELECT * FROM paired_devices ORDER BY created_at DESC LIMIT 200');
    return {
      devices: rows.map((r) => {
        const dto = this.dto(r);
        return { id: r.id, name: r.name, kind: dto.kind, profileId: r.profile_id, profileName: dto.profileName, createdAt: r.created_at, lastSeen: dto.lastSeen, online: dto.online, revokedAt: r.revoked_at, playing: dto.player && dto.player.state !== 'idle' ? dto.player.title : null, controllers: this.controllers.get(r.profile_id)?.size ?? 0 };
      }),
      pending: this.pending(),
      controlSessions: [...this.controllers.values()].reduce((n, s) => n + s.size, 0),
    };
  }
  shutdown(): void {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
    for (const id of [...this.live.keys()]) this.kick(id); // sin «revoked»: el televisor se reconecta cuando el servidor vuelva
    for (const set of this.controllers.values()) for (const c of set) c.end();
    this.controllers.clear();
  }
}
