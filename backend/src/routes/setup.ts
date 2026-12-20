import fs from 'node:fs';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import { HttpError } from '../errors.js';
import type { LibraryService } from '../library/library.service.js';
import { hashPassword, validatePasswordStrength } from '../security/password.js';
import type { Services } from '../services.js';
import { getLanAddresses } from '../utils/network.js';

/** Solo peticiones desde este mismo equipo: el acceso administrativo inicial nunca se crea desde la red. */
export function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** Marcador que deja el asistente al crear el acceso admin (permite seguir el asistente hasta crear el primer perfil). */
const MARKER = 'setup.json';

/**
 * Asistente de primera instalación. Se muestra SOLO si la base está vacía: sin perfiles y sin series/películas,
 * y además (a) no hay acceso administrativo, o (b) el propio asistente lo creó y aún no hay perfil.
 * Una instalación existente (con perfiles o catálogo) nunca lo activa.
 */
export function createSetupRouter(svc: Services, library: LibraryService): Router {
  const r = Router();
  r.use(express.json({ limit: '4kb' }));
  const markerFile = path.join(svc.config.dataDir, MARKER);

  function state() {
    const profileCount = svc.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM profiles WHERE archived_at IS NULL')?.n ?? 0;
    const stats = library.getStats();
    const catalog = (stats.seriesCount ?? 0) + (stats.movieCount ?? 0);
    const adminConfigured = svc.auth.configured;
    const markedByWizard = fs.existsSync(markerFile);
    const needed = profileCount === 0 && catalog === 0 && (!adminConfigured || markedByWizard);
    return { needed, adminConfigured, profileCount, catalog, stats };
  }

  r.get('/status', (_req: Request, res: Response) => {
    const s = state();
    if (!s.needed) {
      // Instalación ya configurada: el marcador ya no hace falta.
      fs.rmSync(markerFile, { force: true });
      res.json({ needed: false });
      return;
    }
    res.json({
      needed: true,
      adminConfigured: s.adminConfigured,
      profileCount: s.profileCount,
      catalog: { series: s.stats.seriesCount ?? 0, movies: s.stats.movieCount ?? 0 },
      ffmpegAvailable: Boolean(s.stats.ffmpegAvailable),
      tmdbConfigured: Boolean(svc.config.tmdb.token),
      mediaRoot: svc.config.mediaRoot,
      moviesRoot: svc.config.moviesRoot,
      mediaRootExists: fs.existsSync(svc.config.mediaRoot),
      moviesRootExists: fs.existsSync(svc.config.moviesRoot),
      port: svc.config.port,
      // Direcciones para otros dispositivos: solo se revelan durante la instalación.
      urls: [`http://localhost:${svc.config.port}`, ...getLanAddresses().map((ip) => `http://${ip}:${svc.config.port}`)],
    });
  });

  r.post('/admin', async (req: Request, res: Response) => {
    const ip = req.socket.remoteAddress;
    if (!isLoopback(ip)) throw new HttpError(403, 'SETUP_LOCAL_ONLY', 'Crea el acceso desde el propio equipo donde está instalado NovaPlay.');
    if (!svc.auth.originOk(req)) throw new HttpError(403, 'BAD_ORIGIN', 'Origen no permitido.');
    const s = state();
    if (!s.needed || s.adminConfigured) throw new HttpError(409, 'SETUP_CLOSED', 'La instalación ya está configurada.');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const problem = validatePasswordStrength(password);
    if (problem) throw new HttpError(400, 'WEAK_PASSWORD', problem);
    fs.mkdirSync(path.dirname(svc.config.adminFile), { recursive: true });
    const tmp = `${svc.config.adminFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ hash: await hashPassword(password), createdAt: new Date().toISOString() }), { mode: 0o600 });
    fs.renameSync(tmp, svc.config.adminFile);
    fs.writeFileSync(markerFile, JSON.stringify({ createdAt: new Date().toISOString() }), { mode: 0o600 });
    svc.auth.audit(svc.auth.clientIp(req), 'setup-admin', true);
    svc.logger.info('setup', 'Acceso de administrador creado desde el asistente');
    res.status(201).json({ ok: true });
  });

  return r;
}
