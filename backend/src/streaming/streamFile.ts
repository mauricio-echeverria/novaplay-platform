import fs from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { HttpError } from '../errors.js';
import { isInside } from '../utils/safePath.js';
import { isClientDisconnect, responseUnusable } from './disconnect.js';
import { parseRange } from './range.js';

export interface StreamTarget {
  absPath: string;
  mimeType: string;
  /** Raíz de medios (ruta real) para verificar que el archivo no escapa de ella. */
  realRoot: string;
  /** Instrumentación opcional (contadores en memoria; nunca bloquea el envío). */
  onHeaders?: () => void;
  onBytes?: (bytes: number) => void;
}

/** Cómo terminó el envío. `client-closed` es una cancelación normal (seek, cierre del reproductor, corte de red). */
export type StreamOutcome =
  | { kind: 'completed'; bytes: number }
  | { kind: 'client-closed'; bytes: number; phase: 'before-headers' | 'before-open' | 'transfer' }
  | { kind: 'rejected'; status: 416 }
  | { kind: 'error'; error: Error; bytes: number };

/**
 * Sirve un archivo con soporte HTTP Range (200 / 206 / 416) usando streams: nunca carga el archivo en memoria.
 *
 * Gestión de desconexiones (el cliente puede irse en CUALQUIER punto, incluidos los `await` previos al pipeline):
 *  - antes de cada fase se comprueba que la respuesta siga viva; si no, se sale sin tocarla y sin abrir el archivo;
 *  - el descriptor se abre explícitamente (FileHandle) y se cierra en todos los caminos (fin, error, cierre del cliente);
 *  - el cierre de la respuesta cancela el pipeline mediante AbortSignal, que destruye el ReadStream;
 *  - un cierre del cliente nunca se propaga como excepción: se devuelve como resultado.
 * Un error real (p. ej. EIO leyendo el disco) sí se devuelve como `error` y la conexión se destruye si ya había cabeceras.
 */
export async function streamFile(req: Request, res: Response, target: StreamTarget): Promise<StreamOutcome> {
  const closed = () => responseUnusable(res);
  const ac = new AbortController();
  const onClose = () => ac.abort();
  res.once('close', onClose);
  try {
    if (closed()) return { kind: 'client-closed', bytes: 0, phase: 'before-headers' };

    let realPath: string;
    try {
      realPath = await fs.realpath(target.absPath);
    } catch {
      throw new HttpError(404, 'FILE_NOT_FOUND', 'El archivo ya no está disponible. Actualiza la biblioteca.');
    }
    // Defensa en profundidad: aunque el ID viene del catálogo, verificamos que siga dentro de MEDIA_ROOT
    // (un enlace simbólico podría haber sido colocado después del escaneo).
    if (!isInside(target.realRoot, realPath)) {
      throw new HttpError(403, 'FORBIDDEN', 'Acceso denegado.');
    }
    const stat = await fs.stat(realPath);
    if (!stat.isFile()) throw new HttpError(404, 'FILE_NOT_FOUND', 'El archivo no existe.');
    if (closed()) return { kind: 'client-closed', bytes: 0, phase: 'before-headers' };

    const size = stat.size;
    const etag = `W/"${size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const lastModified = stat.mtime.toUTCString();

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', target.mimeType);
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', lastModified);
    res.setHeader('Cache-Control', 'private, no-cache');

    // If-Range: si el recurso cambió, se ignora el Range y se envía completo.
    const ifRange = req.headers['if-range'];
    const rangeHeader = ifRange && ifRange !== etag && ifRange !== lastModified ? undefined : req.headers.range;
    const range = parseRange(rangeHeader, size);

    if (range.kind === 'invalid' || range.kind === 'unsatisfiable') {
      res.status(416).setHeader('Content-Range', `bytes */${size}`);
      res.setHeader('Content-Length', '0');
      res.end();
      return { kind: 'rejected', status: 416 };
    }

    let start = 0;
    let end = size - 1;
    if (range.kind === 'range') {
      ({ start, end } = range);
      res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    } else {
      res.status(200);
    }
    res.setHeader('Content-Length', String(size === 0 ? 0 : end - start + 1));
    target.onHeaders?.();

    if (req.method === 'HEAD' || size === 0) {
      res.end();
      return { kind: 'completed', bytes: 0 };
    }

    // Apertura explícita: así el descriptor tiene un dueño claro incluso si el cliente se va justo después.
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try {
      handle = await fs.open(realPath, 'r');
    } catch {
      throw new HttpError(404, 'FILE_NOT_FOUND', 'El archivo ya no está disponible. Actualiza la biblioteca.');
    }
    if (closed()) {
      await handle.close().catch(() => undefined);
      return { kind: 'client-closed', bytes: 0, phase: 'before-open' };
    }

    let sent = 0;
    // FileHandle.createReadStream cierra el descriptor al terminar o al destruirse el stream (autoClose).
    const stream = handle.createReadStream({ start, end, highWaterMark: 1024 * 1024, autoClose: true });
    stream.on('data', (chunk: Buffer | string) => {
      sent += chunk.length;
      target.onBytes?.(chunk.length);
    });
    try {
      await pipeline(stream, res, { signal: ac.signal });
      return { kind: 'completed', bytes: sent };
    } catch (err) {
      // El 'close' que sigue al 'finish' también aborta la señal: si la respuesta terminó y se enviaron todos los bytes, fue un éxito.
      if (res.writableFinished && sent === end - start + 1) return { kind: 'completed', bytes: sent };
      if (isClientDisconnect(err) || closed()) return { kind: 'client-closed', bytes: sent, phase: 'transfer' };
      // Error real de lectura/escritura: la respuesta ya tiene cabeceras (Content-Length), no se puede enviar un JSON.
      res.destroy();
      return { kind: 'error', error: err as Error, bytes: sent };
    } finally {
      stream.destroy(); // idempotente; garantiza el cierre del descriptor
      await handle.close().catch(() => undefined);
    }
  } finally {
    res.off('close', onClose);
  }
}
