import fs from 'node:fs';
import path from 'node:path';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import type { Config } from './config.js';
import { HttpError } from './errors.js';
import type { LibraryService } from './library/library.service.js';
import { createApiRouter } from './routes/api.js';
import { errorCode, isClientDisconnect } from './streaming/disconnect.js';
import { createServices, type Services } from './services.js';
import { isPrivateAddress } from './utils/network.js';

/** POC doméstica: solo se atienden clientes de la red local (o loopback). */
const localNetworkOnly: RequestHandler = (req, res, next) => {
  if (isPrivateAddress(req.socket.remoteAddress)) return next();
  res.status(403).json({ error: { code: 'LOCAL_NETWORK_ONLY', message: 'NovaPlay solo acepta conexiones de la red local.' } });
};

export function createApp(config: Config, library: LibraryService, services?: Services) {
  const svc = services ?? createServices(config, library);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false); // jamás confiar en X-Forwarded-For para decidir el origen

  app.use(localNetworkOnly);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use('/api', createApiRouter(library, svc));

  // Frontend compilado: un único puerto para API + interfaz.
  const indexHtml = path.join(config.frontendDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(config.frontendDist, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml); // fallback SPA
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).type('text/plain').send('NovaPlay API activa. El frontend no está compilado: ejecuta "npm run build" (o "npm run dev").');
    });
  }

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    // Desconexión normal del cliente: no es un error del servidor. No hay a quién responder; se libera la conexión.
    if (isClientDisconnect(err)) {
      svc.logger.debug('http', 'Petición cancelada por el cliente', { method: req.method, path: req.path, code: errorCode(err) ?? null });
      if (!res.destroyed && !res.headersSent) res.destroy();
      return;
    }
    if (res.headersSent) {
      svc.logger.warn('http', 'Error después de enviar cabeceras; se cierra la conexión', { method: req.method, path: req.path, code: errorCode(err) ?? null, message: (err as Error)?.message });
      res.destroy();
      return;
    }
    if (err instanceof HttpError) {
      if (err.extra?.retryAfter) res.setHeader('Retry-After', String(err.extra.retryAfter));
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    // Errores de cliente del analizador de cuerpos (JSON inválido, cuerpo demasiado grande…): 4xx, no un fallo del servidor.
    const e = err as { status?: unknown; statusCode?: unknown; type?: unknown };
    const status = typeof e.status === 'number' ? e.status : typeof e.statusCode === 'number' ? e.statusCode : 0;
    if (status >= 400 && status < 500) {
      res.status(status).json({ error: { code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: status === 413 ? 'Cuerpo demasiado grande.' : 'Petición no válida.' } });
      return;
    }
    const code = errorCode(err);
    svc.logger.error('http', 'Error no controlado', { method: req.method, path: req.path, code: code ?? null, message: (err as Error)?.message, stack: String((err as Error)?.stack ?? '').split('\n').slice(0, 4).join(' | ') });
    svc.incidents.record({ kind: 'server-error', severity: 'error', code: code ?? 'INTERNAL_ERROR', message: (err as Error)?.message, route: `${req.method} ${req.path}` });
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor.' } });
  };
  app.use(onError);

  return Object.assign(app, { services: svc });
}
