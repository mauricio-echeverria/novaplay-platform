import express, { Router, type Request } from 'express';
import { HttpError } from '../errors.js';
import type { ProfileCtx } from '../profiles/ProfileService.js';
import { RateLimiter } from '../security/rateLimit.js';
import type { Services } from '../services.js';
import type { DeviceRow } from '../connect/ConnectService.js';
import { tokenOf } from './profiles.js';

const DEVICE_HEADER = 'x-novaplay-device';
const POLL_HEADER = 'x-novaplay-poll';
const DEVICE_ID_RE = /^pd[a-f0-9]{16}$/;
const PAIR_ID_RE = /^[a-f0-9]{16}$/;

const b = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {});
const ipOf = (req: Request) => req.socket.remoteAddress ?? 'x';
const header = (req: Request, name: string) => { const h = req.headers[name]; return typeof h === 'string' ? h : undefined; };

/**
 * NovaPlay Connect. Sin cookies: toda petición con efectos lleva una cabecera personalizada (X-NovaPlay-Profile / -Device / -Poll),
 * que un sitio ajeno no puede enviar sin permiso CORS (aquí no se concede); además se valida Origin contra Host.
 */
export function createConnectRouter(svc: Services): Router {
  const r = Router();
  const c = svc.connect;
  const rate = new RateLimiter(300, 60_000); // el televisor envía ~30 latidos/min + sondeos de vinculación
  const startRate = new RateLimiter(10, 60_000);
  const cmdRate = new RateLimiter(120, 60_000);
  r.use(express.json({ limit: '32kb', type: ['application/json', 'text/plain'] }));
  r.use((req, _res, next) => {
    if (req.method !== 'GET' && !svc.auth.originOk(req)) return next(new HttpError(403, 'BAD_ORIGIN', 'Origen no permitido.'));
    if (!rate.allow(ipOf(req))) return next(new HttpError(429, 'RATE_LIMITED', 'Demasiadas peticiones.'));
    next();
  });
  r.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  const profile = (req: Request): ProfileCtx => {
    const ctx = svc.profiles.authenticate(tokenOf(req));
    if (!ctx) throw new HttpError(401, 'PROFILE_REQUIRED', 'Selecciona un perfil.');
    return ctx;
  };
  const device = (req: Request): DeviceRow => {
    const d = c.authDevice(header(req, DEVICE_HEADER));
    if (!d) throw new HttpError(401, 'DEVICE_REQUIRED', 'Dispositivo no vinculado o revocado.');
    return d;
  };
  const pairId = (req: Request) => {
    const id = String(req.params.id);
    if (!PAIR_ID_RE.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador inválido.');
    return id;
  };
  const devId = (req: Request) => {
    const id = String(req.params.id);
    if (!DEVICE_ID_RE.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador de dispositivo inválido.');
    return id;
  };

  // ── emparejamiento ──────────────────────────────────────────────────────────
  r.post('/pair/start', (req, res) => {
    if (!startRate.allow(ipOf(req))) throw new HttpError(429, 'RATE_LIMITED', 'Demasiadas solicitudes de vinculación.');
    res.status(201).json(c.start(ipOf(req), req.headers['user-agent'], b(req).name));
  });
  r.get('/pair/:id/status', (req, res) => void res.json(c.status(pairId(req), header(req, POLL_HEADER))));
  r.post('/pair/:id/cancel', (req, res) => { c.cancel(pairId(req), header(req, POLL_HEADER), ipOf(req)); res.json({ ok: true }); });
  r.post('/pair/lookup', (req, res) => void res.json(c.lookup(ipOf(req), { token: b(req).token, code: b(req).code })));
  r.post('/pair/:id/approve', (req, res) => {
    const ctx = profile(req);
    if (b(req).confirm !== true) throw new HttpError(400, 'CONFIRM_REQUIRED', 'La aprobación debe ser explícita (confirm: true).');
    c.approve(pairId(req), ctx, ipOf(req), b(req).name);
    res.json({ ok: true });
  });
  r.post('/pair/:id/reject', (req, res) => { c.reject(pairId(req), ipOf(req)); res.json({ ok: true }); });

  // ── tiempo real ─────────────────────────────────────────────────────────────
  r.post('/ticket', (req, res) => {
    if (header(req, DEVICE_HEADER)) { const d = device(req); res.json({ ticket: c.ticket('device', d.id) }); return; }
    res.json({ ticket: c.ticket('controller', profile(req).profileId) });
  });
  r.get('/events', (req, res) => {
    const kind = req.query.as === 'device' ? 'device' : 'controller';
    if (kind === 'device') c.attachDevice(req.query.ticket, res);
    else c.attachController(req.query.ticket, res);
  });
  r.post('/device/state', (req, res) => { c.report(device(req), b(req)); res.json({ ok: true }); });
  r.post('/device/ack', (req, res) => { c.ack(device(req), b(req).cmdId, b(req).status, b(req).message); res.json({ ok: true }); });

  // ── dispositivos del perfil ─────────────────────────────────────────────────
  r.get('/devices', (req, res) => void res.json({ devices: c.list(profile(req).profileId) }));
  r.patch('/devices/:id', (req, res) => {
    const ctx = profile(req);
    const id = devId(req);
    if ('name' in b(req)) c.rename(ctx.profileId, id, b(req).name);
    if (b(req).preferred === true) c.setPreferred(ctx.profileId, id);
    res.json({ devices: c.list(ctx.profileId) });
  });
  r.delete('/devices/:id', (req, res) => { const ctx = profile(req); c.unlink(ctx.profileId, devId(req), ipOf(req)); res.json({ devices: c.list(ctx.profileId) }); });
  r.post('/devices/:id/command', async (req, res) => {
    const ctx = profile(req);
    if (!cmdRate.allow(ctx.profileId)) throw new HttpError(429, 'RATE_LIMITED', 'Demasiados comandos.');
    res.json(await c.command(ctx.profileId, devId(req), b(req), ipOf(req)));
  });
  return r;
}
