import express, { Router, type Request } from 'express';
import { HttpError } from '../errors.js';
import type { ProgressAction, ProgressEventType } from '../contracts/profile.js';
import type { ProfileCtx } from '../profiles/ProfileService.js';
import { RateLimiter } from '../security/rateLimit.js';
import type { Services } from '../services.js';

const PROFILE_HEADER = 'x-novaplay-profile';
const ID_RE = /^[a-f0-9]{16}$/;
const SERIES_RE = /^[a-f0-9]{12}$/;
const ACTIONS: readonly ProgressAction[] = ['restart', 'watched', 'unwatched', 'hide'];
const TYPES: readonly ProgressEventType[] = ['play', 'resume', 'pause', 'seek', 'tick', 'finish', 'stop'];

const b = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {});
const clientKey = (req: Request) => req.socket.remoteAddress ?? 'x';
export const tokenOf = (req: Request): string | undefined => {
  const h = req.headers[PROFILE_HEADER];
  return typeof h === 'string' ? h : undefined;
};

/**
 * Perfiles personales. IMPORTANTE (documentado): elegir un perfil NO es autenticación fuerte. Un perfil sin PIN lo puede
 * seleccionar cualquier espectador de la red doméstica; con PIN se exige y se bloquea tras varios fallos. Los datos del perfil se
 * sirven siempre por el token emitido al elegirlo (nunca por un profileId enviado por el cliente).
 */
export function createProfilesRouter(svc: Services): Router {
  const r = Router();
  const p = svc.profiles;
  const writes = new RateLimiter(60, 60_000);
  r.use('/profile/import', express.json({ limit: '4mb' }));
  r.use(express.json({ limit: '64kb', type: ['application/json', 'text/plain'] }));
  // Este router se monta en la raíz de /api: el límite de escrituras debe afectar SOLO a las rutas de perfiles. Antes contaba también
  // los POST de NovaPlay Connect (el televisor informa su estado cada 2 s + acks + comandos) y, en ráfagas, devolvía 429 al televisor.
  r.use(['/profile', '/profiles'], (req, _res, next) => (req.method === 'GET' || writes.allow(clientKey(req)) ? next() : next(new HttpError(429, 'RATE_LIMITED', 'Demasiadas peticiones.'))));

  const profileId = (req: Request) => {
    const id = String(req.params.id);
    if (!ID_RE.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador de perfil inválido.');
    return id;
  };
  const auth = (req: Request): ProfileCtx => {
    const ctx = p.authenticate(tokenOf(req) ?? (typeof b(req).token === 'string' ? (b(req).token as string) : undefined));
    if (!ctx) throw new HttpError(401, 'PROFILE_REQUIRED', 'Selecciona un perfil.');
    return ctx;
  };

  // ── selección (público en la LAN) ──────────────────────────────────────────
  r.get('/profiles', (req, res) => {
    const dev = typeof req.query.device === 'string' ? req.query.device : '';
    res.json({ profiles: p.list(), lastProfileId: /^[A-Za-z0-9_-]{8,64}$/.test(dev) ? p.lastProfileOfDevice(dev) : null });
  });
  r.post('/profiles', async (req, res) => {
    const body = b(req);
    const out = await p.create({ name: body.name, avatar: body.avatar, color: body.color, pin: body.pin, prefs: body.prefs });
    svc.logger.info('profiles', 'Perfil creado desde la aplicación', { profile: out.id });
    res.status(201).json({ profile: out });
  });
  r.post('/profiles/:id/select', async (req, res) => {
    const id = profileId(req);
    const body = b(req);
    const out = await p.select(id, body.pin, String(body.deviceId ?? ''), clientKey(req));
    res.json(out);
  });
  const manage = async (req: Request, id: string): Promise<boolean> => {
    const ctx = p.authenticate(tokenOf(req));
    return ctx?.profileId === id;
  };
  r.patch('/profiles/:id', async (req, res) => {
    const id = profileId(req);
    const { currentPin, ...patch } = b(req);
    const out = await p.update(id, patch, { currentPin, clientKey: clientKey(req), viaToken: await manage(req, id) });
    if ('pin' in patch) svc.connect.unlinkProfile(id);
    res.json({ profile: out });
  });
  r.post('/profiles/:id/archive', async (req, res) => {
    const id = profileId(req);
    if (b(req).confirm !== true) throw new HttpError(400, 'CONFIRM_REQUIRED', 'Confirma con confirm: true.');
    if (!(await manage(req, id))) await p.checkPin(id, b(req).currentPin, clientKey(req));
    p.archive(id);
    svc.connect.unlinkProfile(id);
    res.json({ ok: true });
  });

  // ── perfil activo (token) ──────────────────────────────────────────────────
  r.get('/profile/state', (req, res) => {
    const ctx = auth(req);
    const have = Number(req.query.rev);
    const rev = p.revOf(ctx.profileId);
    if (Number.isFinite(have) && have === rev && req.query.rev !== undefined) { res.json({ unchanged: true, rev }); return; }
    res.json(p.state(ctx.profileId));
  });
  r.patch('/profile', async (req, res) => {
    const ctx = auth(req);
    const { currentPin, ...patch } = b(req);
    delete (patch as Record<string, unknown>).token;
    const out = await p.update(ctx.profileId, patch, { currentPin, clientKey: clientKey(req), viaToken: true });
    if ('pin' in patch) svc.connect.unlinkProfile(ctx.profileId);
    res.json({ profile: out });
  });
  r.post('/profile/logout', (req, res) => {
    auth(req);
    p.logout(tokenOf(req)!);
    res.status(204).end();
  });

  const series = (req: Request) => {
    const s = String(req.params.seriesId);
    if (!SERIES_RE.test(s)) throw new HttpError(400, 'INVALID_ID', 'Identificador de serie inválido.');
    return s;
  };
  r.put('/profile/favorites/:seriesId', (req, res) => { p.addFavorite(auth(req).profileId, series(req)); res.json({ ok: true }); });
  r.delete('/profile/favorites/:seriesId', (req, res) => { p.removeFavorite(auth(req).profileId, series(req)); res.json({ ok: true }); });

  r.post('/profile/progress', (req, res) => {
    const ctx = auth(req);
    const body = b(req);
    const type = body.type as ProgressEventType;
    if (!TYPES.includes(type)) throw new HttpError(400, 'INVALID_INPUT', 'Tipo de evento inválido.');
    const state = body.state === 'paused' || body.state === 'buffering' || body.state === 'ended' ? body.state : 'playing';
    const out = p.recordProgress(ctx, {
      playbackId: String(body.playbackId ?? ''), seq: Number(body.seq), type, state, position: Number(body.position),
      duration: typeof body.duration === 'number' ? body.duration : null, deviceId: ctx.deviceId, episodeId: String(body.episodeId ?? ''),
    });
    res.json(out);
  });
  r.post('/profile/progress/action', (req, res) => {
    const ctx = auth(req);
    const body = b(req);
    if (!ACTIONS.includes(body.action as ProgressAction)) throw new HttpError(400, 'INVALID_INPUT', 'Acción inválida.');
    res.json({ progress: p.action(ctx, String(body.episodeId ?? ''), body.action as ProgressAction) });
  });

  r.get('/profile/history', (req, res) => res.json({ history: p.history(auth(req).profileId, Number(req.query.limit) || 200) }));
  r.delete('/profile/history/:hid', (req, res) => {
    const ctx = auth(req);
    const id = Number(req.params.hid);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'INVALID_ID', 'Identificador inválido.');
    if (!p.deleteHistory(ctx.profileId, id)) throw new HttpError(404, 'NOT_FOUND', 'Entrada no encontrada.');
    res.json({ ok: true });
  });

  r.post('/profile/import', (req, res) => {
    const ctx = auth(req);
    const body = b(req);
    if (!Array.isArray(body.favorites) || !Array.isArray(body.progress)) throw new HttpError(400, 'INVALID_INPUT', 'Se esperan favorites y progress.');
    const progress = (body.progress as unknown[]).filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null).map((x) => ({
      episodeId: String(x.episodeId ?? ''), position: Number(x.position), duration: Number(x.duration), completed: x.completed === true, updatedAt: Number(x.updatedAt),
    }));
    const dry = body.dryRun !== false;
    if (!dry && body.confirm !== true) throw new HttpError(400, 'CONFIRM_REQUIRED', 'Confirma la importación con confirm: true.');
    res.json(p.importLocal(ctx, { favorites: (body.favorites as unknown[]).filter((s): s is string => typeof s === 'string'), progress }, dry));
  });
  return r;
}
