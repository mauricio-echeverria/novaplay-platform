import express, { Router } from 'express';
import { HttpError } from '../errors.js';
import type { Services } from '../services.js';
import { parseHeartbeat, parsePlaybackEvent } from '../sessions/SessionManager.js';
import type { ProgressEventInput } from '../profiles/ProfileService.js';
import { tokenOf } from './profiles.js';

/**
 * Endpoints públicos (sin cuenta, como el resto de la reproducción en la LAN) del latido y de los eventos del reproductor.
 * Validan todo el cuerpo, limitan tamaño y frecuencia por IP del socket y nunca crean sesiones por peticiones Range.
 */
export function createSessionRouter(svc: Services): Router {
  const r = Router();
  r.use(express.json({ limit: '4kb', type: ['application/json', 'text/plain'] }));
  r.use((req, _res, next) => {
    if (!svc.sessionLimiter.allow(req.socket.remoteAddress ?? 'x')) return next(new HttpError(429, 'RATE_LIMITED', 'Demasiadas peticiones.'));
    next();
  });
  const ctx = (req: express.Request) => ({ ip: req.socket.remoteAddress ?? 'desconocida', userAgent: req.headers['user-agent'] });

  /** Reenvía a los perfiles el progreso que ya llega por telemetría. Nunca puede romper la reproducción ni la telemetría. */
  const toProfile = (req: express.Request, ev: Omit<ProgressEventInput, 'deviceId'>) => {
    try {
      const token = tokenOf(req) ?? (typeof req.body?.profileToken === 'string' ? req.body.profileToken : undefined);
      const pc = svc.profiles.authenticate(token);
      if (pc) svc.profiles.recordProgress(pc, { ...ev, deviceId: pc.deviceId });
    } catch (e) {
      svc.logger.debug('profiles', 'Progreso de perfil no registrado', { reason: e instanceof Error ? e.message : 'error' });
    }
  };

  r.post('/heartbeat', (req, res) => {
    const hb = parseHeartbeat(req.body);
    svc.sessions.heartbeat(hb, ctx(req));
    if (hb.playback) {
      const seq = Number(req.body?.playback?.seq);
      toProfile(req, { playbackId: hb.playback.playbackId, episodeId: hb.playback.episodeId, seq: Number.isInteger(seq) ? seq : 0, type: 'tick', state: hb.playback.state, position: hb.playback.position, duration: hb.playback.duration });
    } else svc.profiles.authenticate(tokenOf(req) ?? undefined); // mantiene «perfil en este dispositivo» al navegar
    res.status(204).end();
  });

  r.post('/playback-event', (req, res) => {
    const ev = parsePlaybackEvent(req.body);
    svc.sessions.playbackEvent(ev, ctx(req));
    const type = ev.type === 'play' || ev.type === 'resume' || ev.type === 'pause' || ev.type === 'seek' || ev.type === 'finish' || ev.type === 'stop' ? ev.type : null;
    if (type) {
      const st = req.body?.state;
      const state = st === 'paused' || st === 'buffering' || st === 'ended' || st === 'playing' ? st : type === 'pause' ? 'paused' : type === 'finish' ? 'ended' : 'playing';
      const seq = Number(req.body?.seq);
      toProfile(req, { playbackId: ev.playbackId, episodeId: ev.episodeId, seq: Number.isInteger(seq) ? seq : 0, type, state, position: ev.position, duration: ev.duration ?? null });
    }
    if (ev.type === 'error') svc.logger.warn('playback', 'Error de reproducción', { episode: ev.episodeId, message: ev.message ?? null, position: ev.position });
    res.status(204).end();
  });

  return r;
}
