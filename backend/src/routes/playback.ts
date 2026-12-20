import { Router, type Request } from 'express';
import fs from 'node:fs/promises';
import type { ClientCaps, PlaybackMode } from '../contracts/playback.js';
import { HttpError } from '../errors.js';
import { ID_PATTERN } from '../library/ids.js';
import { KEY_PATTERN } from '../playback/PlaybackCache.js';
import type { Services } from '../services.js';
import { PLAYBACK_ID_PATTERN } from '../streaming/StreamStats.js';
import { serveTracked } from '../streaming/serve.js';

const VIDEO = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1', 'mpeg4']);
const AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'ac3', 'eac3']);
const CONTAINERS = new Set(['mp4', 'webm', 'matroska']);
const MODES = new Set<PlaybackMode>(['remux', 'audio-transcode', 'video-transcode']);

const list = (v: unknown, allowed: (s: string) => boolean): string[] =>
  typeof v === 'string' ? [...new Set(v.split(',').map((s) => s.trim().toLowerCase()).filter((s) => s.length <= 12 && allowed(s)))] : [];

/** Capacidades declaradas por el cliente: listas cortas y de valores conocidos (cualquier otra cosa se descarta). */
function parseCaps(q: Request['query']): ClientCaps {
  return {
    video: list(q.vc, (s) => VIDEO.has(s.replace(/:10$/, ''))),
    audio: list(q.ac, (s) => AUDIO.has(s)),
    containers: list(q.ct, (s) => CONTAINERS.has(s)),
  };
}

const idParam = (req: Request, name: string): string => {
  const v = req.params[name];
  if (typeof v !== 'string' || !ID_PATTERN.test(v)) throw new HttpError(400, 'INVALID_ID', 'Identificador no válido.');
  return v;
};

/** Rutas del motor de reproducción. Públicas (como /api/stream): solo sirven lo que el catálogo conoce. */
export function createPlaybackRouter(svc: Services): Router {
  const r = Router();
  const engine = svc.playback;

  // Plan + estado de preparación. Idempotente: el cliente lo sondea hasta status=ready.
  r.get('/episodes/:id/playback', async (req, res) => {
    const id = idParam(req, 'id');
    const force = typeof req.query.force === 'string' && MODES.has(req.query.force as PlaybackMode) ? (req.query.force as PlaybackMode) : undefined;
    const audioRaw = req.query.audio;
    const audio = typeof audioRaw === 'string' && /^\d{1,4}$/.test(audioRaw) ? Number(audioRaw) : undefined;
    const out = await engine.resolve(id, parseCaps(req.query), { audio, force });
    res.setHeader('Cache-Control', 'no-store');
    res.json(out);
  });

  // Variante lista (MP4 completo y verificado), con soporte Range igual que el original.
  r.get('/playback/:episodeId/:key/stream', async (req, res) => {
    const episodeId = idParam(req, 'episodeId');
    const key = req.params.key;
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new HttpError(400, 'INVALID_ID', 'Variante no válida.');
    const meta = await engine.cache.get(episodeId, key);
    if (!meta) throw new HttpError(404, 'VARIANT_NOT_FOUND', 'La variante ya no está disponible; vuelve a solicitar la reproducción.');
    const pbRaw = req.query.pb;
    const pb = typeof pbRaw === 'string' && PLAYBACK_ID_PATTERN.test(pbRaw) ? pbRaw : undefined;
    if (pb) svc.sessions.setMode(pb, meta.mode);
    // La variante queda protegida de la expulsión SOLO mientras la conexión siga abierta. Si el cliente ya se fue durante
    // los await anteriores, 'close' ya se emitió y nunca volvería a dispararse: no se adquiere (antes quedaba fijada para siempre).
    let held = false;
    const release = () => {
      if (held) {
        held = false;
        engine.cache.release(key);
      }
    };
    if (!res.destroyed && !res.writableEnded) {
      engine.cache.acquire(key);
      held = true;
      res.once('close', release);
    }
    try {
      await serveTracked(svc, req, res, { absPath: engine.cache.file(episodeId, key), mimeType: 'video/mp4', realRoot: await fs.realpath(engine.cache.dir) }, { playbackId: pb, route: 'playback-variant', episodeId });
    } finally {
      release();
    }
  });

  // Subtítulos de texto convertidos a WebVTT bajo demanda (el original no se toca).
  r.get('/episodes/:id/subtitles/:index.vtt', async (req, res) => {
    const id = idParam(req, 'id');
    const idx = req.params.index;
    if (typeof idx !== 'string' || !/^\d{1,4}$/.test(idx)) throw new HttpError(400, 'INVALID_ID', 'Pista no válida.');
    const file = await engine.subtitle(id, Number(idx));
    res.type('text/vtt; charset=utf-8').setHeader('Cache-Control', 'private, max-age=3600');
    res.send(await fs.readFile(file));
  });

  return r;
}
