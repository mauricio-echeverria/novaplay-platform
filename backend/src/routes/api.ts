import fs from 'node:fs/promises';
import express, { Router, type Request, type Response } from 'express';
import { HttpError } from '../errors.js';
import { ID_PATTERN } from '../library/ids.js';
import type { LibraryService, ServableFile } from '../library/library.service.js';
import { isClientDisconnect } from '../streaming/disconnect.js';
import { serveTracked } from '../streaming/serve.js';
import { PLAYBACK_ID_PATTERN } from '../streaming/StreamStats.js';
import type { Services } from '../services.js';
import { createSetupRouter } from './setup.js';
import { createAdminRouter } from './admin.js';
import { createSessionRouter } from './session.js';
import { createProfilesRouter } from './profiles.js';
import { createPlaybackRouter } from './playback.js';
import { createConnectRouter } from './connect.js';
import { isInside } from '../utils/safePath.js';
import { isCinemaStat } from '../smartskip/SegmentService.js';

function idParam(req: Request, name: string): string {
  const v = req.params[name];
  if (typeof v !== 'string' || !ID_PATTERN.test(v)) {
    throw new HttpError(400, 'INVALID_ID', `Identificador inválido: ${name}`);
  }
  return v;
}

const imageNotFound = () => new HttpError(404, 'ARTWORK_NOT_FOUND', 'Imagen no disponible.');

/**
 * Sirve una imagen del catálogo. Defensa en profundidad: aunque la ruta salga del catálogo y no del cliente,
 * se re-verifica con realpath que el archivo siga dentro de su raíz permitida (un symlink colocado después
 * del escaneo no puede sacarlo de ahí).
 */
async function sendImage(res: Response, file: ServableFile | undefined): Promise<void> {
  if (!file) throw imageNotFound();
  const [real, realRoot] = await Promise.all([fs.realpath(file.path), fs.realpath(file.root)]).catch(() => {
    throw imageNotFound();
  });
  if (!isInside(realRoot, real)) throw new HttpError(403, 'FORBIDDEN', 'Acceso denegado.');
  const st = await fs.stat(real);
  if (!st.isFile()) throw imageNotFound();
  // El ?v= de la URL cambia con el archivo, así que es seguro cachear.
  res.setHeader('Cache-Control', 'private, max-age=86400');
  // Un SVG generado no necesita scripts ni recursos externos.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  await new Promise<void>((resolve) => {
    res.sendFile(real, (err) => {
      if (err && !res.headersSent && !res.destroyed && !isClientDisconnect(err)) res.status(404).json({ error: { code: 'ARTWORK_NOT_FOUND', message: 'Imagen no disponible.' } });
      resolve();
    });
  });
}

export function createApiRouter(library: LibraryService, svc?: Services): Router {
  const api = Router();
  const startedAt = Date.now();

  if (svc) {
    api.use('/session', createSessionRouter(svc));
    api.use(createProfilesRouter(svc));
    api.use(createPlaybackRouter(svc));
    api.use('/connect', createConnectRouter(svc));
    api.use('/admin', createAdminRouter(svc, library));
    api.use('/setup', createSetupRouter(svc, library));
  }

  api.get('/health', (_req, res) => {
    res.json({ status: 'ok', app: 'novaplay', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });
  });

  api.get('/library', (_req, res) => {
    res.json(library.getStats());
  });

  api.get('/library/issues', (_req, res) => {
    res.json({ issues: library.getIssues() });
  });

  /** IDs antiguos de episodios reorganizados -> ID actual (el frontend migra con esto el progreso guardado). */
  api.get('/library/aliases', (_req, res) => {
    res.json({ aliases: library.getAliases(), migrations: library.getMigrations() });
  });

  api.post('/library/refresh', async (_req, res) => {
    const changes = await library.refresh();
    res.json({ stats: library.getStats(), changes });
  });

  api.get('/series', (_req, res) => {
    res.json({ series: library.listSeries(), stats: library.getStats() });
  });

  /** Películas: entidades independientes (el medio reproducible usa /api/stream/:mediaId). */
  api.get('/movies', (_req, res) => {
    res.json({ movies: library.listMovies(), stats: library.getStats() });
  });

  api.get('/movies/:id', (req, res) => {
    const movie = library.getMovie(idParam(req, 'id'));
    if (!movie) throw new HttpError(404, 'MOVIE_NOT_FOUND', 'Película no encontrada.');
    res.json(movie);
  });

  for (const kind of ['poster', 'backdrop', 'logo'] as const) {
    api.get(`/movies/:id/${kind}`, async (req, res) => {
      const id = idParam(req, 'id');
      if (!library.getMovie(id)) throw new HttpError(404, 'MOVIE_NOT_FOUND', 'Película no encontrada.');
      await sendImage(res, library.resolveArtwork(id, kind));
    });
  }

  /** Búsqueda unificada: series (por nombre) quedan en el cliente; aquí episodios y películas. */
  api.get('/search/movies', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    res.json({ results: library.searchMovies(q) });
  });

  /** Búsqueda local de episodios por título (?q=). Solo lectura sobre el catálogo en memoria. */
  api.get('/search/episodes', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    res.json({ results: library.searchEpisodes(q) });
  });

  api.get('/series/:id', (req, res) => {
    const series = library.getSeries(idParam(req, 'id'));
    if (!series) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    res.json(series);
  });

  api.get('/series/:id/seasons', (req, res) => {
    const seasons = library.getSeasons(idParam(req, 'id'));
    if (!seasons) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    res.json({ seasons });
  });

  api.get('/series/:id/seasons/:season/episodes', (req, res) => {
    const id = idParam(req, 'id');
    const season = Number(req.params.season);
    if (!Number.isInteger(season) || season < 0) throw new HttpError(400, 'INVALID_SEASON', 'Temporada inválida.');
    const episodes = library.getSeasonEpisodes(id, season);
    if (!episodes) throw new HttpError(404, 'SEASON_NOT_FOUND', 'Temporada no encontrada.');
    res.json({ episodes });
  });

  for (const kind of ['poster', 'backdrop', 'logo'] as const) {
    api.get(`/series/:id/${kind}`, async (req, res) => {
      await sendImage(res, library.resolveArtwork(idParam(req, 'id'), kind));
    });
  }

  api.get('/series/:id/seasons/:season/poster', async (req, res) => {
    const id = idParam(req, 'id');
    const season = Number(req.params.season);
    if (!Number.isInteger(season) || season < 0) throw new HttpError(400, 'INVALID_SEASON', 'Temporada inválida.');
    await sendImage(res, library.resolveSeasonPoster(id, season));
  });

  api.get('/episodes/:id/thumbnail', async (req, res) => {
    await sendImage(res, library.resolveThumbnail(idParam(req, 'id')));
  });

  api.get('/episodes/:id', (req, res) => {
    const episode = library.getEpisode(idParam(req, 'id'));
    if (!episode) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    res.json(episode);
  });

  /** Smart Skip: solo intervalos APROBADOS (una detección pendiente nunca llega al reproductor). */
  api.get('/episodes/:id/segments', (req, res) => {
    const id = idParam(req, 'id');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ segments: svc?.segments.forPlayer(library.getEpisode(id)?.id ?? id) ?? [] });
  });

  /** Contadores reales de uso del cine (saltos, siguiente automático, modo ambiente). Lista cerrada de nombres. */
  api.post('/cinema/event', express.json({ limit: '1kb' }), (req, res) => {
    const name = (req.body as { name?: unknown } | undefined)?.name;
    if (!isCinemaStat(name)) throw new HttpError(400, 'INVALID_EVENT', 'Evento no válido.');
    svc?.segments.bump(name);
    res.status(204).end();
  });

  api.get('/stream/:episodeId', async (req, res) => {
    const entry = library.resolveEpisodeFile(idParam(req, 'episodeId'));
    if (!entry) throw new HttpError(404, 'EPISODE_NOT_FOUND', 'Episodio no encontrado.');
    if (entry.episode.sizeBytes === 0) throw new HttpError(422, 'EMPTY_FILE', 'El archivo del episodio está vacío (0 bytes).');
    const realRoot = await fs.realpath(entry.root).catch(() => {
      throw new HttpError(404, 'MEDIA_ROOT_MISSING', 'La carpeta de medios no existe.');
    });
    // ?pb= es un identificador opaco de reproducción (no contiene datos sensibles); si no es válido se ignora.
    const pbRaw = req.query.pb;
    const pb = typeof pbRaw === 'string' && PLAYBACK_ID_PATTERN.test(pbRaw) ? pbRaw : undefined;
    if (pb) svc?.sessions.setMode(pb, 'direct');
    await serveTracked(svc, req, res, { absPath: entry.absPath, mimeType: entry.episode.mimeType, realRoot }, { playbackId: pb, route: 'stream', episodeId: entry.episode.id });
  });

  api.use((_req, _res) => {
    throw new HttpError(404, 'NOT_FOUND', 'Ruta de API no encontrada.');
  });

  return api;
}
