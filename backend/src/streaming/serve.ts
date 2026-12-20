import type { Request, Response } from 'express';
import { HttpError } from '../errors.js';
import type { Logger } from '../logging/Logger.js';
import type { SessionManager } from '../sessions/SessionManager.js';
import type { StreamIncidents } from './StreamIncidents.js';
import type { StreamStats } from './StreamStats.js';
import { streamFile, type StreamTarget } from './streamFile.js';

export interface ServeDeps {
  streams: StreamStats;
  sessions: SessionManager;
  incidents: StreamIncidents;
  logger: Logger;
}

/**
 * Sirve un archivo con seguimiento completo: contabiliza bytes, distingue cancelación normal de error real y registra
 * solo lo segundo (incidencia + log). Lanza HttpError solo si aún no se enviaron cabeceras (el middleware responde JSON).
 */
export async function serveTracked(
  deps: ServeDeps | undefined,
  req: Request,
  res: Response,
  target: Omit<StreamTarget, 'onHeaders' | 'onBytes'>,
  meta: { playbackId?: string; route: string; episodeId?: string },
): Promise<void> {
  const track = deps?.streams.begin(req, res, meta.playbackId);
  try {
    const outcome = await streamFile(req, res, { ...target, onHeaders: track?.onHeaders, onBytes: track?.onBytes });
    track?.end(outcome);
    if (outcome.kind === 'error' && deps) {
      deps.logger.error('streaming', 'Error real al servir vídeo', { route: meta.route, episode: meta.episodeId, code: (outcome.error as NodeJS.ErrnoException).code, message: outcome.error.message, bytes: outcome.bytes });
      deps.incidents.record({ kind: 'server-error', severity: 'error', code: (outcome.error as NodeJS.ErrnoException).code ?? 'STREAM_ERROR', message: outcome.error.message, playbackId: meta.playbackId, episodeId: meta.episodeId, route: meta.route, detail: { bytes: outcome.bytes } });
    }
  } catch (err) {
    track?.end({ kind: 'thrown', status: err instanceof HttpError ? err.status : 500 });
    throw err;
  }
}
