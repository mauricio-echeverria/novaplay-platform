import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';
import type { Db } from '../persistence/db.js';
import { hashPassword, verifyPassword } from '../security/password.js';
import {
  AVATARS, type AdminProfileRow, type AvatarKey, type HistoryDto, type ImportSummary, type LocalImport, type ProfileDetail, type ProfilePrefs,
  type ProfilePublic, type ProfileState, type ProgressAction, type ProgressDto, type ProgressEventType, type ProgressResult,
} from '../contracts/profile.js';

const MAX_PROFILES = 12;
const TOKEN_TTL_MS = 365 * 24 * 3600_000;
const PIN_RE = /^\d{4,8}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const PB_RE = /^[A-Za-z0-9_-]{6,40}$/;
const COALESCE_MS = 5000;
const PIN_FAILS = 5;
const PIN_LOCK_MS = 5 * 60_000;

export interface EpisodeLookup { seriesId: string; seriesName: string; season: number; number: number; title: string; durationSeconds: number | null }
export interface ProfileDeps {
  db: Db;
  lookupEpisode: (id: string) => EpisodeLookup | null;
  seriesExists: (id: string) => boolean;
  now?: () => number;
  log?: (level: 'info' | 'warn', msg: string, ctx?: Record<string, unknown>) => void;
}
export interface ProfileCtx { profileId: string; deviceId: string }
export interface ProgressEventInput {
  playbackId: string; seq: number; type: ProgressEventType; state: 'playing' | 'paused' | 'buffering' | 'ended';
  position: number; duration: number | null; deviceId: string; episodeId: string;
}

interface ProfileRow { id: string; name: string; avatar: string; color: string; pin_hash: string | null; prefs: string; rev: number; created_at: number; archived_at: number | null; sort_order: number }
interface ProgressRow { profile_id: string; episode_id: string; series_id: string; position: number; duration: number | null; completed: number; hidden: number; updated_at: number; device_id: string | null; playback_id: string | null; last_seq: number }
interface HistoryRow { id: number; playback_id: string; episode_id: string; series_id: string; started_at: number; last_at: number; watched_s: number; completed: number; last_pos: number | null; last_state: string | null; hidden: number }

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const clampNum = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

export function sanitizePrefs(raw: unknown): ProfilePrefs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const lang = (v: unknown) => (typeof v === 'string' && /^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined);
  const out: ProfilePrefs = {};
  const a = lang(r.audioLang); if (a) out.audioLang = a;
  const s = lang(r.subtitleLang); if (s) out.subtitleLang = s;
  if (typeof r.subtitlesOn === 'boolean') out.subtitlesOn = r.subtitlesOn;
  if (typeof r.autoplay === 'boolean') out.autoplay = r.autoplay;
  const sp = clampNum(r.speed, 0.5, 2); if (sp !== null) out.speed = Math.round(sp * 100) / 100;
  for (const k of ['autoSkipIntro', 'autoSkipRecap', 'autoSkipCredits'] as const) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  const cd = clampNum(r.nextCountdown, 3, 30); if (cd !== null) out.nextCountdown = Math.round(cd);
  return out;
}

export class ProfileService {
  private readonly now: () => number;
  private readonly fails = new Map<string, { n: number; at: number; until: number }>();
  private readonly lastWrite = new Map<string, number>();
  private readonly deviceActive = new Map<string, { profileId: string; name: string; at: number }>();
  private touchAt = new Map<string, number>();

  constructor(private readonly d: ProfileDeps) {
    this.now = d.now ?? Date.now;
  }

  // ── perfiles ────────────────────────────────────────────────────────────────
  private row(id: string): ProfileRow | undefined {
    return this.d.db.get<ProfileRow>('SELECT * FROM profiles WHERE id = ?', id);
  }
  private active(id: string): ProfileRow {
    const r = this.row(id);
    if (!r || r.archived_at) throw new HttpError(404, 'PROFILE_NOT_FOUND', 'Perfil no encontrado.');
    return r;
  }
  private pub = (r: ProfileRow): ProfilePublic => ({ id: r.id, name: r.name, avatar: r.avatar as AvatarKey, color: r.color, hasPin: !!r.pin_hash });
  private detail = (r: ProfileRow): ProfileDetail => ({ ...this.pub(r), prefs: sanitizePrefs(JSON.parse(r.prefs || '{}')), createdAt: r.created_at });

  list(): ProfilePublic[] {
    return this.d.db.all<ProfileRow>('SELECT * FROM profiles WHERE archived_at IS NULL ORDER BY sort_order, created_at').map(this.pub);
  }
  count(): number {
    return this.d.db.get<{ n: number }>('SELECT COUNT(*) n FROM profiles WHERE archived_at IS NULL')?.n ?? 0;
  }

  private validName(name: unknown, exceptId?: string): string {
    if (typeof name !== 'string') throw new HttpError(400, 'INVALID_NAME', 'El nombre es obligatorio.');
    const n = name.trim().replace(/\s+/g, ' ');
    if (n.length < 1 || n.length > 24) throw new HttpError(400, 'INVALID_NAME', 'El nombre debe tener entre 1 y 24 caracteres.');
    const dup = this.d.db.get<{ id: string }>('SELECT id FROM profiles WHERE archived_at IS NULL AND lower(name) = lower(?) AND id <> ?', n, exceptId ?? '');
    if (dup) throw new HttpError(409, 'NAME_TAKEN', 'Ya existe un perfil con ese nombre.');
    return n;
  }
  private validLook(avatar: unknown, color: unknown): { avatar: AvatarKey; color: string } {
    if (typeof avatar !== 'string' || !(AVATARS as readonly string[]).includes(avatar)) throw new HttpError(400, 'INVALID_AVATAR', 'Avatar no válido.');
    if (typeof color !== 'string' || !COLOR_RE.test(color)) throw new HttpError(400, 'INVALID_COLOR', 'Color no válido (#RRGGBB).');
    return { avatar: avatar as AvatarKey, color: color.toLowerCase() };
  }
  private async pinHash(pin: unknown): Promise<string> {
    if (typeof pin !== 'string' || !PIN_RE.test(pin)) throw new HttpError(400, 'INVALID_PIN', 'El PIN debe tener de 4 a 8 dígitos.');
    return hashPassword(pin);
  }

  async create(input: { name: unknown; avatar: unknown; color: unknown; pin?: unknown; prefs?: unknown }): Promise<ProfileDetail> {
    if (this.count() >= MAX_PROFILES) throw new HttpError(409, 'TOO_MANY_PROFILES', `Máximo ${MAX_PROFILES} perfiles.`);
    const name = this.validName(input.name);
    const look = this.validLook(input.avatar, input.color);
    const pin = input.pin === undefined || input.pin === null || input.pin === '' ? null : await this.pinHash(input.pin);
    const id = randomUUID().replace(/-/g, '').slice(0, 16);
    const t = this.now();
    const order = (this.d.db.get<{ m: number | null }>('SELECT MAX(sort_order) m FROM profiles')?.m ?? 0) + 1;
    this.d.db.run('INSERT INTO profiles (id,name,avatar,color,pin_hash,prefs,rev,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,0,?,?,?)', id, name, look.avatar, look.color, pin, JSON.stringify(sanitizePrefs(input.prefs)), order, t, t);
    this.d.log?.('info', 'Perfil creado', { profile: id });
    return this.detail(this.row(id)!);
  }

  /** Verifica el PIN con bloqueo temporal por (cliente, perfil). Un perfil sin PIN siempre pasa. */
  async checkPin(profileId: string, pin: unknown, clientKey: string): Promise<void> {
    const r = this.active(profileId);
    if (!r.pin_hash) return;
    const key = `${clientKey}|${profileId}`;
    const f = this.fails.get(key);
    if (f && f.until > this.now()) throw new HttpError(429, 'PIN_LOCKED', 'Demasiados intentos. Espera unos minutos.');
    if (typeof pin !== 'string' || !PIN_RE.test(pin) || !(await verifyPassword(pin, r.pin_hash))) {
      const n = (f && this.now() - f.at < PIN_LOCK_MS ? f.n : 0) + 1;
      this.fails.set(key, { n, at: this.now(), until: n >= PIN_FAILS ? this.now() + PIN_LOCK_MS : 0 });
      this.d.log?.('warn', 'PIN de perfil incorrecto', { profile: profileId, attempt: n });
      throw new HttpError(403, 'PIN_INVALID', 'PIN incorrecto.');
    }
    this.fails.delete(key);
  }

  async update(id: string, patch: Record<string, unknown>, opts: { currentPin?: unknown; clientKey: string; viaToken: boolean }): Promise<ProfileDetail> {
    const r = this.active(id);
    // Cambiar o quitar el PIN exige conocer el actual, incluso con sesión de perfil.
    const touchesPin = 'pin' in patch;
    if (r.pin_hash && (touchesPin || !opts.viaToken)) await this.checkPin(id, opts.currentPin, opts.clientKey);
    const sets: string[] = []; const vals: Array<string | number | null> = [];
    if ('name' in patch) { sets.push('name = ?'); vals.push(this.validName(patch.name, id)); }
    if ('avatar' in patch || 'color' in patch) {
      const look = this.validLook(patch.avatar ?? r.avatar, patch.color ?? r.color);
      sets.push('avatar = ?', 'color = ?'); vals.push(look.avatar, look.color);
    }
    if (touchesPin) { sets.push('pin_hash = ?'); vals.push(patch.pin === null || patch.pin === '' ? null : await this.pinHash(patch.pin)); }
    if ('prefs' in patch) { sets.push('prefs = ?'); vals.push(JSON.stringify({ ...sanitizePrefs(JSON.parse(r.prefs || '{}')), ...sanitizePrefs(patch.prefs) })); }
    if (sets.length) {
      this.d.db.run(`UPDATE profiles SET ${sets.join(', ')}, updated_at = ?, rev = rev + 1 WHERE id = ?`, ...vals, this.now(), id);
      if (touchesPin) this.revoke(id); // un PIN nuevo cierra las sesiones abiertas de ese perfil
    }
    return this.detail(this.row(id)!);
  }

  /** Archiva (no borra): favoritos, progreso e historial se conservan y el perfil se puede restaurar desde el Control Center. */
  archive(id: string): void {
    this.active(id);
    this.d.db.run('UPDATE profiles SET archived_at = ?, updated_at = ? WHERE id = ?', this.now(), this.now(), id);
    this.revoke(id);
    this.d.log?.('info', 'Perfil archivado', { profile: id });
  }
  restore(id: string): void {
    if (!this.row(id)) throw new HttpError(404, 'PROFILE_NOT_FOUND', 'Perfil no encontrado.');
    if (this.count() >= MAX_PROFILES) throw new HttpError(409, 'TOO_MANY_PROFILES', `Máximo ${MAX_PROFILES} perfiles.`);
    const r = this.row(id)!;
    const dup = this.d.db.get('SELECT 1 x FROM profiles WHERE archived_at IS NULL AND lower(name) = lower(?) AND id <> ?', r.name, id);
    if (dup) throw new HttpError(409, 'NAME_TAKEN', 'Ya existe un perfil activo con ese nombre.');
    this.d.db.run('UPDATE profiles SET archived_at = NULL, updated_at = ? WHERE id = ?', this.now(), id);
  }
  resetPin(id: string): void {
    if (!this.row(id)) throw new HttpError(404, 'PROFILE_NOT_FOUND', 'Perfil no encontrado.');
    this.d.db.run('UPDATE profiles SET pin_hash = NULL, updated_at = ? WHERE id = ?', this.now(), id);
    this.revoke(id);
  }

  // ── sesiones de perfil (token por dispositivo) ──────────────────────────────
  async select(profileId: string, pin: unknown, deviceId: string, clientKey: string): Promise<{ token: string; profile: ProfileDetail }> {
    if (!ID_RE.test(deviceId)) throw new HttpError(400, 'INVALID_INPUT', 'Dispositivo inválido.');
    await this.checkPin(profileId, pin, clientKey);
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    // Un dispositivo tiene una sesión de perfil a la vez: elegir otro perfil sustituye la anterior.
    this.d.db.run('DELETE FROM profile_sessions WHERE device_id = ?', deviceId);
    this.d.db.run('INSERT INTO profile_sessions (token_hash, profile_id, device_id, created_at, last_seen) VALUES (?,?,?,?,?)', sha(token), profileId, deviceId, t, t);
    this.d.db.run('INSERT INTO device_profiles (device_id, profile_id, updated_at) VALUES (?,?,?) ON CONFLICT(device_id) DO UPDATE SET profile_id = excluded.profile_id, updated_at = excluded.updated_at', deviceId, profileId, t);
    return { token, profile: this.detail(this.active(profileId)) };
  }
  /** Sesión de perfil para un dispositivo ya autorizado por otra vía (vinculación confirmada en el celular con la sesión del perfil). No valida PIN. */
  issueSession(profileId: string, deviceId: string): string {
    this.active(profileId);
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    this.d.db.run('DELETE FROM profile_sessions WHERE device_id = ?', deviceId);
    this.d.db.run('INSERT INTO profile_sessions (token_hash, profile_id, device_id, created_at, last_seen) VALUES (?,?,?,?,?)', sha(token), profileId, deviceId, t, t);
    this.d.db.run('INSERT INTO device_profiles (device_id, profile_id, updated_at) VALUES (?,?,?) ON CONFLICT(device_id) DO UPDATE SET profile_id = excluded.profile_id, updated_at = excluded.updated_at', deviceId, profileId, t);
    return token;
  }
  /** Cierra la sesión de perfil de un dispositivo concreto. */
  revokeDevice(deviceId: string): void {
    this.d.db.run('DELETE FROM profile_sessions WHERE device_id = ?', deviceId);
    this.deviceActive.delete(deviceId);
  }
  profileName(id: string): string {
    return this.row(id)?.name ?? '';
  }
  /** Resuelve el token a (perfil, dispositivo). Nunca se confía en un profileId enviado por el cliente. */
  authenticate(token: unknown): ProfileCtx | null {
    if (typeof token !== 'string' || token.length < 20 || token.length > 80) return null;
    const h = sha(token);
    const s = this.d.db.get<{ profile_id: string; device_id: string; last_seen: number }>('SELECT profile_id, device_id, last_seen FROM profile_sessions WHERE token_hash = ?', h);
    if (!s) return null;
    const t = this.now();
    if (t - s.last_seen > TOKEN_TTL_MS) { this.d.db.run('DELETE FROM profile_sessions WHERE token_hash = ?', h); return null; }
    const p = this.row(s.profile_id);
    if (!p || p.archived_at) return null;
    if (t - (this.touchAt.get(h) ?? 0) > 60_000) { this.touchAt.set(h, t); this.d.db.run('UPDATE profile_sessions SET last_seen = ? WHERE token_hash = ?', t, h); }
    this.deviceActive.set(s.device_id, { profileId: p.id, name: p.name, at: t });
    return { profileId: s.profile_id, deviceId: s.device_id };
  }
  logout(token: string): void {
    this.d.db.run('DELETE FROM profile_sessions WHERE token_hash = ?', sha(token));
  }
  private revoke(profileId: string): void {
    for (const s of this.d.db.all<{ device_id: string }>('SELECT device_id FROM profile_sessions WHERE profile_id = ?', profileId)) this.deviceActive.delete(s.device_id);
    this.d.db.run('DELETE FROM profile_sessions WHERE profile_id = ?', profileId);
  }
  lastProfileOfDevice(deviceId: string): string | null {
    const r = this.d.db.get<{ profile_id: string }>('SELECT profile_id FROM device_profiles WHERE device_id = ?', deviceId);
    return r && this.row(r.profile_id)?.archived_at === null ? r.profile_id : null;
  }
  /** Para el Control Center: perfil que tiene seleccionado un dispositivo (declarado por la persona, no autenticado). */
  profileOnDevice(deviceId: string): { id: string; name: string } | null {
    const a = this.deviceActive.get(deviceId);
    if (a) return { id: a.profileId, name: a.name };
    const s = this.d.db.get<{ profile_id: string }>('SELECT profile_id FROM profile_sessions WHERE device_id = ?', deviceId);
    const p = s ? this.row(s.profile_id) : undefined;
    return p && !p.archived_at ? { id: p.id, name: p.name } : null;
  }

  // ── favoritos ───────────────────────────────────────────────────────────────
  private bump(profileId: string): void {
    this.d.db.run('UPDATE profiles SET rev = rev + 1 WHERE id = ?', profileId);
  }
  addFavorite(profileId: string, seriesId: string): void {
    if (!this.d.seriesExists(seriesId)) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    this.d.db.transaction(() => {
      const had = this.d.db.get('SELECT 1 x FROM profile_favorites WHERE profile_id = ? AND series_id = ?', profileId, seriesId);
      if (had) return;
      this.d.db.run('INSERT INTO profile_favorites (profile_id, series_id, added_at) VALUES (?,?,?)', profileId, seriesId, this.now());
      this.bump(profileId);
    });
  }
  removeFavorite(profileId: string, seriesId: string): void {
    this.d.db.transaction(() => {
      const had = this.d.db.get('SELECT 1 x FROM profile_favorites WHERE profile_id = ? AND series_id = ?', profileId, seriesId);
      if (!had) return;
      this.d.db.run('DELETE FROM profile_favorites WHERE profile_id = ? AND series_id = ?', profileId, seriesId);
      this.bump(profileId);
    });
  }

  // ── estado sincronizable ────────────────────────────────────────────────────
  private toDto(r: ProgressRow): ProgressDto | null {
    const e = this.d.lookupEpisode(r.episode_id);
    if (!e) return null;
    return {
      episodeId: r.episode_id, seriesId: e.seriesId, seriesName: e.seriesName, season: e.season, number: e.number, title: e.title,
      position: r.position, duration: r.duration ?? e.durationSeconds ?? 0, completed: !!r.completed, hidden: !!r.hidden, updatedAt: r.updated_at, deviceId: r.device_id,
    };
  }
  revOf(profileId: string): number {
    return this.d.db.get<{ rev: number }>('SELECT rev FROM profiles WHERE id = ?', profileId)?.rev ?? 0;
  }
  state(profileId: string): ProfileState {
    const p = this.active(profileId);
    return {
      profile: this.detail(p), rev: p.rev,
      favorites: this.d.db.all<{ series_id: string; added_at: number }>('SELECT series_id, added_at FROM profile_favorites WHERE profile_id = ? ORDER BY added_at', profileId).map((f) => ({ seriesId: f.series_id, addedAt: f.added_at })),
      progress: this.d.db.all<ProgressRow>('SELECT * FROM playback_progress WHERE profile_id = ?', profileId).map((r) => this.toDto(r)).filter((x): x is ProgressDto => !!x),
    };
  }

  // ── progreso: reglas de conflicto ───────────────────────────────────────────
  /**
   * Reglas (ver docs/control-center/PROFILES.md):
   *  1. La hora que manda es la del SERVIDOR; el reloj de cada dispositivo no se usa para ordenar.
   *  2. Cada reproducción tiene un playbackId. Una fila de progreso tiene un único propietario (playback_id).
   *  3. Una reproducción NUEVA (playbackId nunca visto en este perfil) toma el relevo; una ya vista que no es la propietaria
   *     es `superseded` (otro dispositivo continuó después) y se descarta.
   *  4. Dentro de la propietaria solo cuenta `seq` creciente: eventos repetidos o fuera de orden son `stale`.
   *  5. NO se usa «la posición más alta»: retroceder es válido.
   *  6. «Completado» solo con finish/ended o ≥95 % reproducido; abrir un episodio no lo completa ni lo reinicia.
   */
  recordProgress(ctx: ProfileCtx, ev: ProgressEventInput): ProgressResult {
    if (!PB_RE.test(ev.playbackId) || !Number.isFinite(ev.position) || ev.position < 0 || !Number.isInteger(ev.seq) || ev.seq < 0) throw new HttpError(400, 'INVALID_INPUT', 'Evento de progreso inválido.');
    const ep = this.d.lookupEpisode(ev.episodeId);
    if (!ep) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    const now = this.now();
    const duration = ev.duration && ev.duration > 0 ? ev.duration : (ep.durationSeconds ?? null);
    const position = duration ? Math.min(ev.position, duration) : ev.position;
    const ended = ev.type === 'finish' || ev.state === 'ended';

    return this.d.db.transaction<ProgressResult>(() => {
      const row = this.d.db.get<ProgressRow>('SELECT * FROM playback_progress WHERE profile_id = ? AND episode_id = ?', ctx.profileId, ev.episodeId);
      const hist = this.d.db.get<HistoryRow>('SELECT * FROM playback_history WHERE profile_id = ? AND playback_id = ?', ctx.profileId, ev.playbackId);
      const owner = row?.playback_id ?? null;
      const isNew = !hist;
      if (owner && owner !== ev.playbackId && !isNew) return { applied: false, reason: 'superseded', ...(row ? { progress: this.toDto(row) ?? undefined } : {}) };
      if (owner === ev.playbackId && ev.seq <= (row?.last_seq ?? -1) && !isNew) return { applied: false, reason: 'stale' };
      if (ev.type === 'tick' && ev.state !== 'playing' && !isNew) return { applied: false, reason: 'ignored' };

      // Historial: tiempo realmente reproducido (sin pausas ni saltos), igual criterio que el Session Manager.
      let watched = hist?.watched_s ?? 0;
      if (hist && hist.last_state === 'playing' && hist.last_pos !== null) {
        const dPos = position - hist.last_pos;
        const dWall = (now - hist.last_at) / 1000;
        if (dPos > 0 && dPos <= dWall * 1.6 + 1) watched += dPos;
      }
      if (duration) watched = Math.min(watched, duration);
      const frac = duration ? position / duration : 0;
      const completedNow = ended || (!!duration && frac >= 0.95);
      const wasCompleted = !!row?.completed;
      // Reanudar un episodio ya visto lo vuelve «en curso»; solo abrirlo (posición < 10 s, pausado) no cambia nada.
      const reopened = wasCompleted && !completedNow && ev.state === 'playing' && position >= 10;
      const completed = completedNow ? 1 : reopened ? 0 : row?.completed ?? 0;
      const finalPos = ended && duration ? duration : position;
      const active = ev.state === 'playing' && position >= 10;
      const hidden = active ? 0 : row?.hidden ?? 0;

      // Coalescencia: los latidos periódicos no escriben cada vez; los eventos relevantes sí.
      const key = `${ctx.profileId}|${ev.episodeId}`;
      const heavy = ev.type !== 'tick' || isNew || ended;
      if (!heavy && now - (this.lastWrite.get(key) ?? 0) < COALESCE_MS) return { applied: true, reason: 'coalesced' };
      this.lastWrite.set(key, now);

      if (hist) {
        this.d.db.run('UPDATE playback_history SET last_at = ?, watched_s = ?, completed = MAX(completed, ?), last_pos = ?, last_state = ? WHERE id = ?', now, watched, completed ? 1 : 0, position, ev.state, hist.id);
      } else {
        this.d.db.run('INSERT INTO playback_history (profile_id, playback_id, episode_id, series_id, device_id, started_at, last_at, watched_s, completed, last_pos, last_state) VALUES (?,?,?,?,?,?,?,?,?,?,?)', ctx.profileId, ev.playbackId, ev.episodeId, ep.seriesId, ctx.deviceId, now, now, 0, completed ? 1 : 0, position, ev.state);
      }
      this.d.db.run(
        `INSERT INTO playback_progress (profile_id, episode_id, series_id, position, duration, completed, hidden, updated_at, device_id, playback_id, last_seq)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(profile_id, episode_id) DO UPDATE SET position = excluded.position, duration = COALESCE(excluded.duration, duration), completed = excluded.completed,
           hidden = excluded.hidden, updated_at = excluded.updated_at, device_id = excluded.device_id, playback_id = excluded.playback_id, last_seq = excluded.last_seq`,
        ctx.profileId, ev.episodeId, ep.seriesId, finalPos, duration, completed, hidden, now, ctx.deviceId, ev.playbackId, ev.seq,
      );
      this.bump(ctx.profileId);
      const saved = this.d.db.get<ProgressRow>('SELECT * FROM playback_progress WHERE profile_id = ? AND episode_id = ?', ctx.profileId, ev.episodeId)!;
      return { applied: true, progress: this.toDto(saved) ?? undefined };
    });
  }

  /** Acciones explícitas del usuario sobre un episodio. Fijan un propietario «action:*»: los eventos tardíos de reproducciones anteriores no las deshacen. */
  action(ctx: ProfileCtx, episodeId: string, action: ProgressAction): ProgressDto | null {
    const ep = this.d.lookupEpisode(episodeId);
    if (!ep) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    const now = this.now();
    return this.d.db.transaction(() => {
      const row = this.d.db.get<ProgressRow>('SELECT * FROM playback_progress WHERE profile_id = ? AND episode_id = ?', ctx.profileId, episodeId);
      const dur = row?.duration ?? ep.durationSeconds ?? null;
      let pos = row?.position ?? 0, completed = row?.completed ?? 0, hidden = row?.hidden ?? 0;
      if (action === 'restart' || action === 'unwatched') { pos = 0; completed = 0; hidden = action === 'unwatched' ? 1 : 0; }
      else if (action === 'watched') { completed = 1; hidden = 0; pos = dur ?? pos; }
      else hidden = 1;
      this.d.db.run(
        `INSERT INTO playback_progress (profile_id, episode_id, series_id, position, duration, completed, hidden, updated_at, device_id, playback_id, last_seq)
         VALUES (?,?,?,?,?,?,?,?,?,?,0)
         ON CONFLICT(profile_id, episode_id) DO UPDATE SET position = excluded.position, completed = excluded.completed, hidden = excluded.hidden,
           updated_at = excluded.updated_at, device_id = excluded.device_id, playback_id = excluded.playback_id, last_seq = 0`,
        ctx.profileId, episodeId, ep.seriesId, pos, dur, completed, hidden, now, ctx.deviceId, `action:${randomBytes(6).toString('hex')}`,
      );
      this.bump(ctx.profileId);
      return this.toDto(this.d.db.get<ProgressRow>('SELECT * FROM playback_progress WHERE profile_id = ? AND episode_id = ?', ctx.profileId, episodeId)!);
    });
  }

  // ── historial ───────────────────────────────────────────────────────────────
  history(profileId: string, limit = 200): HistoryDto[] {
    const out: HistoryDto[] = [];
    for (const h of this.d.db.all<HistoryRow>('SELECT * FROM playback_history WHERE profile_id = ? AND hidden = 0 ORDER BY last_at DESC LIMIT ?', profileId, Math.min(500, Math.max(1, limit)))) {
      const e = this.d.lookupEpisode(h.episode_id);
      if (!e) continue;
      out.push({ id: h.id, episodeId: h.episode_id, seriesId: e.seriesId, seriesName: e.seriesName, season: e.season, number: e.number, title: e.title, startedAt: h.started_at, lastAt: h.last_at, watchedSeconds: Math.round(h.watched_s), completed: !!h.completed });
    }
    return out;
  }
  /** Oculta la entrada (borrado lógico): conserva el playbackId para que eventos tardíos no se confundan con una reproducción nueva. */
  deleteHistory(profileId: string, id: number): boolean {
    const had = this.d.db.get('SELECT 1 x FROM playback_history WHERE id = ? AND profile_id = ? AND hidden = 0', id, profileId);
    if (!had) return false;
    this.d.db.run('UPDATE playback_history SET hidden = 1 WHERE id = ? AND profile_id = ?', id, profileId);
    this.bump(profileId);
    return true;
  }

  // ── migración desde localStorage ────────────────────────────────────────────
  /** Fusiona datos locales de UN navegador. Idempotente: un segundo envío idéntico no cambia nada. dryRun solo calcula el resumen. */
  importLocal(ctx: ProfileCtx, data: LocalImport, dryRun: boolean): ImportSummary {
    const now = this.now();
    const sum: ImportSummary = { favorites: { new: 0, existing: 0, unknown: 0 }, progress: { new: 0, newer: 0, keepServer: 0, unknown: 0 }, applied: !dryRun, alreadyImported: false };
    const favs = [...new Set(data.favorites.filter((s) => typeof s === 'string'))].slice(0, 2000);
    const prog = data.progress.slice(0, 20000);
    const apply = (): void => {
      let i = 0;
      for (const sid of favs) {
        if (!this.d.seriesExists(sid)) { sum.favorites.unknown++; continue; }
        const had = this.d.db.get('SELECT 1 x FROM profile_favorites WHERE profile_id = ? AND series_id = ?', ctx.profileId, sid);
        if (had) { sum.favorites.existing++; continue; }
        sum.favorites.new++;
        if (!dryRun) this.d.db.run('INSERT INTO profile_favorites (profile_id, series_id, added_at) VALUES (?,?,?)', ctx.profileId, sid, now - (favs.length - i));
        i++;
      }
      for (const e of prog) {
        const ep = this.d.lookupEpisode(e.episodeId);
        const upd = clampNum(e.updatedAt, 0, now);
        if (!ep || upd === null || !Number.isFinite(e.position) || e.position < 0) { sum.progress.unknown++; continue; }
        const row = this.d.db.get<ProgressRow>('SELECT * FROM playback_progress WHERE profile_id = ? AND episode_id = ?', ctx.profileId, e.episodeId);
        if (row && row.updated_at >= upd) { sum.progress.keepServer++; continue; }
        if (row) sum.progress.newer++; else sum.progress.new++;
        if (dryRun) continue;
        const dur = Number.isFinite(e.duration) && e.duration > 0 ? e.duration : (row?.duration ?? ep.durationSeconds ?? null);
        const pos = dur ? Math.min(e.position, dur) : e.position;
        this.d.db.run(
          `INSERT INTO playback_progress (profile_id, episode_id, series_id, position, duration, completed, hidden, updated_at, device_id, playback_id, last_seq)
           VALUES (?,?,?,?,?,?,0,?,?,?,0)
           ON CONFLICT(profile_id, episode_id) DO UPDATE SET position = excluded.position, duration = COALESCE(excluded.duration, duration), completed = excluded.completed,
             hidden = 0, updated_at = excluded.updated_at, device_id = excluded.device_id, playback_id = excluded.playback_id, last_seq = 0`,
          ctx.profileId, e.episodeId, ep.seriesId, pos, dur, e.completed ? 1 : 0, upd, ctx.deviceId, `import:${ctx.deviceId.slice(0, 12)}`,
        );
      }
    };
    if (dryRun) { apply(); return sum; }
    this.d.db.transaction(() => {
      apply();
      this.d.db.run('INSERT INTO profile_imports (profile_id, device_id, at, favorites_added, progress_applied, progress_skipped) VALUES (?,?,?,?,?,?)', ctx.profileId, ctx.deviceId, now, sum.favorites.new, sum.progress.new + sum.progress.newer, sum.progress.keepServer + sum.progress.unknown);
      if (sum.favorites.new || sum.progress.new || sum.progress.newer) this.bump(ctx.profileId);
    });
    sum.alreadyImported = sum.favorites.new + sum.progress.new + sum.progress.newer === 0;
    this.d.log?.('info', 'Migración de datos locales', { profile: ctx.profileId, favorites: sum.favorites.new, progress: sum.progress.new + sum.progress.newer });
    return sum;
  }

  // ── Control Center ──────────────────────────────────────────────────────────
  adminList(): AdminProfileRow[] {
    return this.d.db.all<ProfileRow>('SELECT * FROM profiles ORDER BY archived_at IS NOT NULL, sort_order, created_at').map((r) => {
      const n = (sql: string) => this.d.db.get<{ n: number }>(sql, r.id)?.n ?? 0;
      return {
        ...this.pub(r), createdAt: r.created_at, archivedAt: r.archived_at,
        favorites: n('SELECT COUNT(*) n FROM profile_favorites WHERE profile_id = ?'),
        progressEntries: n('SELECT COUNT(*) n FROM playback_progress WHERE profile_id = ?'),
        historyEntries: n('SELECT COUNT(*) n FROM playback_history WHERE profile_id = ? AND hidden = 0'),
        lastActivity: this.d.db.get<{ t: number | null }>('SELECT MAX(last_at) t FROM playback_history WHERE profile_id = ?', r.id)?.t ?? null,
        devices: n('SELECT COUNT(*) n FROM profile_sessions WHERE profile_id = ?'),
      };
    });
  }
}
