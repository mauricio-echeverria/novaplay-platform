import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import type { HistoryRange, JobsResponse, SettingsResponse } from '../contracts/admin.js';
import { HttpError } from '../errors.js';
import { ID_PATTERN } from '../library/ids.js';
import type { LibraryService } from '../library/library.service.js';
import { buildStreamingHealth } from '../monitoring/streamingHealth.js';
import { buildAdminLibrary } from '../monitoring/libraryAdmin.js';
import { episodeKeyOf } from '../library/metadata/MetadataStore.js';
import { buildMetadataCoverage } from '../monitoring/metadataCoverage.js';
import type { LogLevel } from '../logging/Logger.js';
import type { Services } from '../services.js';

const RANGES = new Set<HistoryRange>(['1h', '6h', '24h', '7d', '30d']);

const asyncH = (fn: (req: Request, res: Response) => Promise<void> | void) => (req: Request, res: Response, next: express.NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

function seriesIdParam(req: Request): string {
  const v = req.params.id;
  if (typeof v !== 'string' || !ID_PATTERN.test(v)) throw new HttpError(400, 'INVALID_ID', 'Identificador inválido.');
  return v;
}

const bodyOf = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});

/**
 * /api/admin/*: TODO exige sesión de administrador (cookie HttpOnly) salvo /auth/status y /auth/login. Las peticiones
 * que cambian estado exigen además el token CSRF y un Origin coherente. Cada acción queda en la auditoría.
 */
export function createAdminRouter(svc: Services, library: LibraryService): Router {
  const r = Router();
  const { auth } = svc;
  r.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  r.use('/metadata', express.json({ limit: '1mb' }));
  r.use(express.json({ limit: '8kb' }));

  // ── autenticación ───────────────────────────────────────────────────────────
  r.get('/auth/status', (req, res) => {
    res.json(auth.status(req));
  });

  r.post(
    '/auth/login',
    asyncH(async (req, res) => {
      if (!auth.originOk(req)) throw new HttpError(403, 'BAD_ORIGIN', 'Origen no permitido.');
      const { token, csrf } = await auth.login(req, bodyOf(req).password);
      res.setHeader('Set-Cookie', auth.cookieHeader(req, token));
      res.json({ configured: true, authenticated: true, csrfToken: csrf });
    }),
  );

  r.post('/auth/logout', auth.require, (req, res) => {
    auth.logout(req);
    res.setHeader('Set-Cookie', auth.cookieHeader(req, null));
    res.json({ configured: auth.configured, authenticated: false });
  });

  // Todo lo que sigue exige sesión.
  r.use(auth.require);
  const audit = (req: Request, action: string, target?: string, detail?: string, ok = true) => {
    auth.audit(auth.clientIp(req), action, ok, target, detail);
    svc.logger.info('admin', `Acción de administrador: ${action}`, { target: target ?? null, ip: auth.clientIp(req) });
  };

  // ── lectura ─────────────────────────────────────────────────────────────────
  r.get('/overview', asyncH(async (_req, res) => void res.json(await svc.overview())));
  r.get('/system', asyncH(async (_req, res) => {
    const [info, storage] = await Promise.all([svc.metrics.systemInfo(svc.startedAt), svc.storage.refresh()]);
    res.json({ info, storage });
  }));
  r.get('/metrics/current', (_req, res) => void res.json({ sample: svc.metrics.current(), intervalMs: svc.metrics.intervalMs }));
  r.get('/metrics/history', (req, res) => {
    const range = String(req.query.range ?? '1h') as HistoryRange;
    if (!RANGES.has(range)) throw new HttpError(400, 'INVALID_INPUT', 'Rango inválido (1h, 6h, 24h, 7d, 30d).');
    res.json(svc.metrics.history(range));
  });
  r.get('/metrics/events', (req, res) => {
    if (!svc.live.add(res, svc.liveBundle())) throw new HttpError(503, 'TOO_MANY_STREAMS', 'Demasiadas conexiones en vivo.');
    void req;
  });
  r.get('/sessions', (_req, res) => void res.json(svc.sessions.snapshot()));
  r.get('/streams', (_req, res) => {
    const snap = svc.sessions.snapshot();
    res.json({ summary: snap.summary, streams: snap.streams, totals: svc.streams.totals() });
  });
  r.get('/streaming/health', (_req, res) => void res.json(buildStreamingHealth(svc, library)));
  r.get('/library', asyncH(async (_req, res) => void res.json(await buildAdminLibrary(library))));
  r.get('/jobs', (_req, res) => {
    const q = library.media.jobs;
    const out: JobsResponse = { summary: q.summary(), jobs: q.list(300), byType: q.byType() };
    res.json(out);
  });
  r.get('/logs', (req, res) => {
    const level = ['debug', 'info', 'warn', 'error'].includes(String(req.query.level)) ? (String(req.query.level) as LogLevel) : undefined;
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : undefined;
    const component = typeof req.query.component === 'string' ? req.query.component.slice(0, 40) : undefined;
    res.json({ entries: svc.logger.query({ level, component, q, limit }), components: svc.logger.components(), level: svc.logger.getLevel(), files: svc.logger.fileInfo() });
  });
  r.get('/analytics', (req, res) => {
    svc.sessions.flush();
    res.json(svc.analytics.compute(Number(req.query.days) || 7));
  });
  r.get('/health', asyncH(async (_req, res) => void res.json(await svc.health.check(0))));
  r.get('/settings', (_req, res) => {
    const c = svc.config;
    const out: SettingsResponse = {
      retention: c.retention, metricsIntervalMs: c.metricsIntervalMs, sessionTimeoutSeconds: c.sessionTimeoutSeconds, adminIdleMinutes: c.adminIdleMinutes,
      logLevel: svc.logger.getLevel(), mediaConcurrency: c.mediaConcurrency, database: { sizeBytes: svc.db.sizeBytes(), schemaVersion: svc.db.schemaVersion },
      logs: svc.logger.fileInfo(), audit: auth.auditLog(60), devices: svc.sessions.knownDevices(),
      access: { transport: _reqSecure(_req), note: 'HomeFlix sirve HTTP en tu red local: el tráfico (incluida la contraseña de administrador) no va cifrado de extremo a extremo. Úsalo solo en una red doméstica de confianza; para HTTPS local ver README.' },
    };
    res.json(out);
  });
  const _reqSecure = (req: Request): 'http' | 'https' => (req.secure ? 'https' : 'http');

  // ── artwork · TMDB (rutas estáticas antes de /artwork/:id) ───────────────────
  const tmdbKind = (v: unknown) => (v === 'poster' || v === 'backdrop' || v === 'logo' ? v : null);
  const mediaOf = (v: unknown) => (v === 'tv' || v === 'movie' ? v : undefined);
  const idList = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined);
  r.get('/artwork/tmdb/status', (_req, res) => void res.json(svc.tmdb.status()));
  r.get('/artwork/tmdb/bulk', (_req, res) => void res.json(svc.tmdb.bulkState()));
  r.post('/artwork/tmdb/bulk/preview', (req, res) => {
    confirmed(req);
    const b = bodyOf(req);
    const state = svc.tmdb.startBulkPreview({ ids: idList(b.ids), language: typeof b.language === 'string' ? b.language : undefined });
    audit(req, 'artwork.tmdb.bulk-preview', undefined, `${state.total} elementos`);
    res.json(state);
  });
  r.post('/artwork/tmdb/bulk/apply', (req, res) => {
    confirmed(req);
    const state = svc.tmdb.startBulkApply({ ids: idList(bodyOf(req).ids) });
    audit(req, 'artwork.tmdb.bulk-apply', undefined, `${state.total} elementos`);
    res.json(state);
  });
  r.post('/artwork/tmdb/bulk/cancel', (req, res) => {
    confirmed(req);
    svc.tmdb.cancelBulk();
    res.json({ ok: true });
  });
  r.get('/artwork/:id/tmdb/search', asyncH(async (req, res) => {
    const year = Number(req.query.year);
    res.json(await svc.tmdb.search(seriesIdParam(req), {
      query: typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : undefined, ...(Number.isInteger(year) && year > 1800 ? { year } : {}), mediaType: mediaOf(req.query.type),
    }));
  }));
  r.get('/artwork/:id/tmdb/match', asyncH(async (req, res) => void res.json({ match: await svc.tmdb.getMatch(seriesIdParam(req)) })));
  r.post('/artwork/:id/tmdb/match', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const b = bodyOf(req);
    const media = mediaOf(b.mediaType);
    if (!media || typeof b.tmdbId !== 'number') throw new HttpError(400, 'INVALID_INPUT', 'tmdbId y mediaType son obligatorios.');
    const m = await svc.tmdb.setMatch(id, b.tmdbId, media, 'manual');
    audit(req, 'artwork.tmdb.match', id, `${media}:${b.tmdbId}`);
    res.json({ match: m });
  }));
  r.delete('/artwork/:id/tmdb/match', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    await svc.tmdb.clearMatch(id);
    audit(req, 'artwork.tmdb.unmatch', id);
    res.json({ ok: true });
  }));
  r.get('/artwork/:id/tmdb/images', asyncH(async (req, res) => void res.json(await svc.tmdb.images(seriesIdParam(req)))));
  r.get('/artwork/:id/tmdb/seasons', asyncH(async (req, res) => void res.json({ seasons: await svc.tmdb.seasonCandidates(seriesIdParam(req)) })));
  r.get('/artwork/:id/tmdb/preview', asyncH(async (req, res) => {
    seriesIdParam(req);
    const kind = tmdbKind(req.query.kind);
    const p = String(req.query.path ?? '');
    if (!kind || !/^\/[A-Za-z0-9_-]+\.(jpg|png)$/.test(p)) throw new HttpError(400, 'INVALID_INPUT', 'Parámetros inválidos.');
    const buf = await svc.tmdb.preview(p, kind);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.type(p.endsWith('.png') ? 'image/png' : 'image/jpeg').send(buf);
  }));
  r.post('/artwork/:id/tmdb/apply', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const b = bodyOf(req);
    const kind = tmdbKind(b.kind);
    if (!kind || typeof b.filePath !== 'string' || !/^\/[A-Za-z0-9_-]+\.(jpg|png)$/.test(b.filePath)) throw new HttpError(400, 'INVALID_INPUT', 'kind y filePath son obligatorios.');
    const season = b.season === undefined ? undefined : Number(b.season);
    if (season !== undefined && (!Number.isInteger(season) || season < 0 || season > 99 || kind !== 'poster')) throw new HttpError(400, 'INVALID_INPUT', 'Temporada inválida.');
    const r2 = await svc.tmdb.apply(id, { kind, filePath: b.filePath, language: typeof b.language === 'string' ? b.language : null, force: b.force === true, ...(season !== undefined ? { season } : {}) });
    audit(req, 'artwork.tmdb.apply', id, `${season !== undefined ? `season-${season}` : kind}:${b.filePath}${b.force === true ? ' (forzado)' : ''}`);
    res.json({ ok: true, ...r2 });
  }));
  r.post('/artwork/:id/tmdb/release', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const kind = tmdbKind(bodyOf(req).kind);
    if (!kind) throw new HttpError(400, 'INVALID_INPUT', 'kind es obligatorio.');
    const out = await svc.tmdb.release(id, kind);
    audit(req, 'artwork.tmdb.release', id, kind);
    res.json({ ok: true, ...out });
  }));

  // ── artwork ─────────────────────────────────────────────────────────────────
  r.get('/artwork/:id', asyncH(async (req, res) => void res.json(await svc.artworkAdmin.detail(seriesIdParam(req)))));
  const sendJpeg = async (res: Response, file: string) => {
    const st = await fs.stat(file).catch(() => null);
    if (!st?.isFile()) throw new HttpError(404, 'NOT_FOUND', 'Imagen no disponible.');
    res.setHeader('Cache-Control', 'private, max-age=300');
    await new Promise<void>((resolve) => res.sendFile(file, () => resolve()));
  };
  r.get('/artwork/:id/candidates/:file', asyncH(async (req, res) => sendJpeg(res, svc.artworkAdmin.candidateFile(seriesIdParam(req), String(req.params.file)))));
  r.get('/artwork/:id/history/:file', asyncH(async (req, res) => sendJpeg(res, svc.artworkAdmin.historyFile(seriesIdParam(req), String(req.params.file)))));

  // ── acciones (CSRF verificado por auth.require) ─────────────────────────────
  const confirmed = (req: Request) => {
    if (bodyOf(req).confirm !== true) throw new HttpError(400, 'CONFIRMATION_REQUIRED', 'Esta acción requiere confirmación explícita (confirm: true).');
  };

  r.post('/library/refresh', asyncH(async (req, res) => {
    audit(req, 'library.refresh');
    const changes = await library.media.jobs.track({ type: 'scan', label: 'Escaneo manual de la biblioteca' }, () => library.refresh());
    res.json({ stats: library.getStats(), changes });
  }));

  r.post('/artwork/:id/candidates', asyncH(async (req, res) => {
    const id = seriesIdParam(req);
    svc.artworkAdmin.findCandidates(id);
    audit(req, 'artwork.candidates', id);
    res.status(202).json({ queued: true });
  }));

  r.post('/artwork/:id/regenerate', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const b = bodyOf(req);
    const result = svc.artworkAdmin.regenerate(id, { poster: b.poster === true, backdrop: b.backdrop === true, thumbnails: b.thumbnails === true });
    audit(req, 'artwork.regenerate', id, JSON.stringify({ poster: b.poster === true, backdrop: b.backdrop === true, thumbnails: b.thumbnails === true }));
    res.status(202).json(result);
  }));

  r.post('/artwork/:id/select', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const b = bodyOf(req);
    const kind = b.kind === 'poster' || b.kind === 'backdrop' ? b.kind : null;
    if (!kind || typeof b.candidateId !== 'string') throw new HttpError(400, 'INVALID_INPUT', 'kind y candidateId son obligatorios.');
    const fx = b.focusX === undefined ? undefined : Number(b.focusX);
    if (fx !== undefined && !(Number.isFinite(fx) && fx >= 0 && fx <= 1)) throw new HttpError(400, 'INVALID_INPUT', 'focusX debe estar entre 0 y 1.');
    await svc.artworkAdmin.select(id, b.candidateId, kind, fx);
    audit(req, 'artwork.select', id, `${kind}:${b.candidateId}${fx !== undefined ? `@${fx}` : ''}`);
    res.json({ ok: true });
  }));

  r.post('/artwork/:id/restore', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const file = bodyOf(req).file;
    if (typeof file !== 'string') throw new HttpError(400, 'INVALID_INPUT', 'file es obligatorio.');
    await svc.artworkAdmin.restore(id, file);
    audit(req, 'artwork.restore', id, file);
    res.json({ ok: true });
  }));

  r.post('/artwork/:id/state', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    const b = bodyOf(req);
    const kind = b.kind === 'poster' || b.kind === 'backdrop' ? b.kind : null;
    if (!kind) throw new HttpError(400, 'INVALID_INPUT', 'kind es obligatorio.');
    const state = { approved: typeof b.approved === 'boolean' ? b.approved : undefined, locked: typeof b.locked === 'boolean' ? b.locked : undefined };
    if (state.approved === undefined && state.locked === undefined) throw new HttpError(400, 'INVALID_INPUT', 'Indica approved y/o locked.');
    await svc.artworkAdmin.setState(id, kind, state);
    audit(req, 'artwork.state', id, `${kind}:${JSON.stringify(state)}`);
    res.json({ ok: true });
  }));

  r.post('/artwork/:id/recompose', asyncH(async (req, res) => {
    confirmed(req);
    const id = seriesIdParam(req);
    await svc.artworkAdmin.recompose(id);
    audit(req, 'artwork.recompose', id);
    res.json({ ok: true });
  }));

  const jobId = (req: Request) => {
    const v = req.params.jobId;
    if (typeof v !== 'string' || !/^j\d{1,9}$/.test(v)) throw new HttpError(400, 'INVALID_ID', 'Identificador de trabajo inválido.');
    return v;
  };
  r.post('/jobs/:jobId/retry', (req, res) => {
    const id = jobId(req);
    const out = library.media.jobs.retry(id);
    audit(req, 'job.retry', id, out.ok ? undefined : out.reason, out.ok);
    if (!out.ok) throw new HttpError(409, 'CANNOT_RETRY', out.reason);
    res.status(202).json({ ok: true });
  });
  r.post('/jobs/:jobId/cancel', (req, res) => {
    const id = jobId(req);
    const out = library.media.jobs.cancel(id);
    audit(req, 'job.cancel', id, out.ok ? undefined : out.reason, out.ok);
    if (!out.ok) throw new HttpError(409, 'CANNOT_CANCEL', out.reason);
    res.json({ ok: true });
  });

  r.post('/devices/:deviceId/name', (req, res) => {
    const id = String(req.params.deviceId);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador inválido.');
    const name = bodyOf(req).name;
    if (name !== null && typeof name !== 'string') throw new HttpError(400, 'INVALID_INPUT', 'name debe ser texto o null.');
    if (!svc.sessions.renameDevice(id, name as string | null)) throw new HttpError(404, 'DEVICE_NOT_FOUND', 'Dispositivo desconocido.');
    audit(req, 'device.rename', id);
    res.json({ ok: true });
  });

  // ── editor de metadatos (metadata.json / episodes.json con historial) ──────────
  const editableSeries = (req: Request) => {
    const id = seriesIdParam(req);
    const d = library.getContainer(id);
    if (!d) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie o película no encontrada.');
    return { id, d };
  };
  const needConfirm = (req: Request) => {
    if (bodyOf(req).confirm !== true) throw new HttpError(400, 'CONFIRM_REQUIRED', 'Confirma el cambio con confirm: true.');
  };
  const actor = (req: Request) => auth.clientIp(req);
  const validKeysOf = (d: NonNullable<ReturnType<LibraryService['getContainer']>>) => new Set(d.seasons.flatMap((s) => s.episodes.map((e) => episodeKeyOf(e.season, e.number))));
  const refreshNow = () => library.refresh().catch(() => undefined);

  r.get('/metadata/series/:id', asyncH(async (req, res) => {
    const { id, d } = editableSeries(req);
    const [meta, saved, history] = await Promise.all([svc.metadata.readSeries(id), svc.metadata.readEpisodes(id), svc.metadata.history(id)]);
    const episodes = d.seasons.flatMap((s) => s.episodes).map((e) => {
      const key = episodeKeyOf(e.season, e.number);
      const m = saved.episodes[key];
      const status: 'complete' | 'no-title' | 'no-synopsis' | 'empty' = !m?.title && !m?.description ? (e.hasTitle ? 'no-synopsis' : 'empty') : !m?.title && !e.hasTitle ? 'no-title' : !m?.description ? 'no-synopsis' : 'complete';
      return { key, id: e.id, season: e.season, number: e.number, fileName: e.fileName, available: e.available, effectiveTitle: e.title, hasTitle: e.hasTitle, saved: m ?? null, status };
    });
    res.json({ id, name: d.name, series: meta, sources: saved.sources, episodes, history });
  }));

  r.put('/metadata/series/:id', asyncH(async (req, res) => {
    const { id } = editableSeries(req);
    needConfirm(req);
    const patch = bodyOf(req).patch;
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) throw new HttpError(400, 'INVALID_INPUT', 'patch debe ser un objeto.');
    const out = await svc.metadata.updateSeries(id, patch as Record<string, unknown>, actor(req)).catch((e) => { audit(req, 'metadata.series', id, e instanceof HttpError ? e.code : 'error', false); throw e; });
    audit(req, 'metadata.series', id, out.changed.join(','));
    if (out.changed.length) await refreshNow();
    res.json({ ok: true, changed: out.changed });
  }));

  r.put('/metadata/series/:id/episodes', asyncH(async (req, res) => {
    const { id, d } = editableSeries(req);
    needConfirm(req);
    const b = bodyOf(req);
    if (typeof b.changes !== 'object' || b.changes === null || Array.isArray(b.changes)) throw new HttpError(400, 'INVALID_INPUT', 'changes debe ser un objeto { "S01E01": {…} }.');
    const sources = Array.isArray(b.sources) ? b.sources.filter((x): x is string => typeof x === 'string') : [];
    const out = await svc.metadata.updateEpisodes(id, validKeysOf(d), b.changes as Record<string, unknown>, { overwrite: b.overwrite === true, sources }, actor(req)).catch((e) => { audit(req, 'metadata.episodes', id, e instanceof HttpError ? e.code : 'error', false); throw e; });
    audit(req, 'metadata.episodes', id, `${out.written} escritos, ${out.skipped} sin pisar${b.overwrite === true ? ', overwrite' : ''}`);
    if (out.written) await refreshNow();
    res.json({ ok: true, ...out });
  }));

  /** Vista previa (apply=false) o aplicación (apply=true + confirm) de un borrador JSON de episodios. */
  r.post('/metadata/series/:id/import', asyncH(async (req, res) => {
    const { id, d } = editableSeries(req);
    const b = bodyOf(req);
    const draft = b.draft as { episodes?: unknown; sources?: unknown } | undefined;
    if (typeof draft !== 'object' || draft === null || typeof draft.episodes !== 'object' || draft.episodes === null || Array.isArray(draft.episodes)) throw new HttpError(400, 'INVALID_DRAFT', 'El borrador debe tener la forma { "episodes": { "S01E01": {…} } }.');
    const incoming = draft.episodes as Record<string, unknown>;
    if (Object.keys(incoming).length > 2000) throw new HttpError(400, 'DRAFT_TOO_LARGE', 'Demasiados episodios en el borrador.');
    const saved = await svc.metadata.readEpisodes(id);
    const preview = svc.metadata.previewEpisodes(saved.episodes, validKeysOf(d), incoming);
    const { accepted, ...summary } = preview;
    if (b.apply !== true) { res.json({ applied: false, ...summary }); return; }
    needConfirm(req);
    const sources = Array.isArray(draft.sources) ? draft.sources.filter((x): x is string => typeof x === 'string') : [];
    const out = await svc.metadata.updateEpisodes(id, validKeysOf(d), accepted, { overwrite: b.overwrite === true, sources }, actor(req));
    audit(req, 'metadata.import', id, `${out.written} escritos, ${out.skipped} sin pisar${b.overwrite === true ? ', overwrite' : ''}`);
    if (out.written) await refreshNow();
    res.json({ applied: true, ...summary, written: out.written, skipped: out.skipped });
  }));

  r.get('/metadata/series/:id/export', asyncH(async (req, res) => {
    const { id, d } = editableSeries(req);
    const saved = await svc.metadata.readEpisodes(id);
    const valid = validKeysOf(d);
    const episodes = Object.fromEntries(Object.entries(saved.episodes).filter(([k]) => valid.has(k)));
    audit(req, 'metadata.export', id);
    res.setHeader('Content-Disposition', `attachment; filename="episodes-${id}.json"`);
    res.json({ sources: saved.sources, episodes });
  }));

  r.get('/metadata/series/:id/history', asyncH(async (req, res) => void res.json(await svc.metadata.history(editableSeries(req).id))));
  r.post('/metadata/series/:id/restore', asyncH(async (req, res) => {
    const { id } = editableSeries(req);
    needConfirm(req);
    const b = bodyOf(req);
    if ((b.file !== 'metadata' && b.file !== 'episodes') || typeof b.version !== 'string') throw new HttpError(400, 'INVALID_INPUT', 'Indica file (metadata|episodes) y version.');
    await svc.metadata.restore(id, b.file, b.version, actor(req)).catch((e) => { audit(req, 'metadata.restore', id, e instanceof HttpError ? e.code : 'error', false); throw e; });
    audit(req, 'metadata.restore', id, `${b.file}@${b.version}`);
    await refreshNow();
    res.json({ ok: true });
  }));

  // ── integridad, duplicados y copias de la aplicación ───────────────────────────
  r.get('/library/integrity', asyncH(async (_req, res) => void res.json(svc.integrity.last ?? (await svc.integrity.run(false)))));
  r.post('/library/integrity/run', asyncH(async (req, res) => {
    const deep = bodyOf(req).deep === true;
    audit(req, 'integrity.run', undefined, deep ? 'deep' : 'quick');
    res.json(await svc.integrity.run(deep));
  }));
  r.get('/library/duplicates', asyncH(async (_req, res) => {
    await svc.duplicates.loadLast();
    res.json(svc.duplicates.status());
  }));
  r.post('/library/duplicates/scan', (req, res) => {
    const started = svc.duplicates.start();
    audit(req, 'duplicates.scan', undefined, started ? 'iniciado' : 'ya en curso');
    res.status(202).json({ started, ...svc.duplicates.status() });
  });
  r.get('/backups', asyncH(async (_req, res) => void res.json({ app: await svc.appBackup.list() })));
  r.post('/backups/app', asyncH(async (req, res) => {
    const out = await svc.appBackup.create().catch((e) => { audit(req, 'backup.app', undefined, (e as Error).message, false); throw new HttpError(500, 'BACKUP_FAILED', 'No se pudo crear la copia de la aplicación.'); });
    audit(req, 'backup.app', out.name, `${out.files} archivos`);
    res.json({ ok: true, name: out.name, files: out.files, bytes: out.bytes });
  }));

  // ── perfiles (administración): sin PIN visible, nunca borra datos ─────────────
  const profId = (req: Request) => {
    const id = String(req.params.id);
    if (!/^[a-f0-9]{16}$/.test(id)) throw new HttpError(400, 'INVALID_ID', 'Identificador de perfil inválido.');
    return id;
  };
  // ── Smart Skip (intervalos por episodio) ───────────────────────────────────
  r.get('/smart-skip', (_req, res) => void res.json({ ffmpegAvailable: !!library.media.tools, job: svc.segments.jobState(), stats: svc.segments.stats(), series: svc.segments.seriesRows() }));
  r.get('/smart-skip/series/:id', (req, res) => void res.json({ episodes: svc.segments.seriesDetail(seriesIdParam(req)), job: svc.segments.jobState() }));
  r.post('/smart-skip/series/:id/analyze', (req, res) => {
    const id = seriesIdParam(req); needConfirm(req);
    const season = bodyOf(req).season;
    svc.segments.enqueue(id, typeof season === 'number' && Number.isInteger(season) && season > 0 ? season : null);
    audit(req, 'smartskip.analyze', id); res.json({ ok: true, job: svc.segments.jobState() });
  });
  r.post('/smart-skip/analyze-all', (req, res) => { needConfirm(req); const n = svc.segments.enqueueAll(); audit(req, 'smartskip.analyze-all', String(n)); res.json({ ok: true, queued: n, job: svc.segments.jobState() }); });
  r.post('/smart-skip/cancel', (req, res) => { needConfirm(req); svc.segments.cancel(); audit(req, 'smartskip.cancel', ''); res.json({ ok: true }); });
  r.put('/smart-skip/episodes/:id', (req, res) => {
    const id = seriesIdParam(req); needConfirm(req); const b = bodyOf(req);
    const seg = svc.segments.setManual(id, b.kind, b.start, b.end); audit(req, 'smartskip.set', `${id}:${seg.kind}`); res.json({ segment: seg });
  });
  r.delete('/smart-skip/episodes/:id/:kind', (req, res) => { const id = seriesIdParam(req); needConfirm(req); svc.segments.remove(id, req.params.kind); audit(req, 'smartskip.remove', `${id}:${String(req.params.kind)}`); res.json({ ok: true }); });
  r.post('/smart-skip/status', (req, res) => {
    needConfirm(req); const b = bodyOf(req);
    const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is number => Number.isInteger(x)) : [];
    const n = svc.segments.setStatus(ids, b.status as 'pending' | 'approved' | 'disabled'); audit(req, 'smartskip.status', `${String(b.status)}:${n}`); res.json({ ok: true, updated: n });
  });
  r.post('/smart-skip/series/:id/approve', (req, res) => {
    const id = seriesIdParam(req); needConfirm(req);
    const min = typeof bodyOf(req).minConfidence === 'number' ? Math.min(1, Math.max(0, bodyOf(req).minConfidence as number)) : 0.6;
    const n = svc.segments.approvePending(id, min); audit(req, 'smartskip.approve', `${id}:${n}`); res.json({ ok: true, updated: n });
  });
  r.post('/smart-skip/apply', (req, res) => {
    needConfirm(req); const b = bodyOf(req);
    const targets = Array.isArray(b.targets) ? b.targets.filter((x): x is string => typeof x === 'string' && ID_PATTERN.test(x)) : [];
    const out = svc.segments.applyTo(String(b.source ?? ''), b.kind, targets); audit(req, 'smartskip.apply', `${String(b.source)}:${out.applied}`); res.json({ ok: true, ...out });
  });
  r.get('/connect', (_req, res) => void res.json(svc.connect.adminSnapshot()));
  r.post('/connect/devices/:id/revoke', (req, res) => { needConfirm(req); svc.connect.unlink('', String(req.params.id), req.admin?.ip ?? 'admin', true); audit(req, 'connect.revoke', String(req.params.id)); res.json({ ok: true }); });
  r.get('/profiles', (_req, res) => void res.json({ profiles: svc.profiles.adminList() }));
  r.post('/profiles/:id/archive', (req, res) => { const id = profId(req); needConfirm(req); svc.profiles.archive(id); audit(req, 'profile.archive', id); res.json({ ok: true }); });
  r.post('/profiles/:id/restore', (req, res) => { const id = profId(req); svc.profiles.restore(id); audit(req, 'profile.restore', id); res.json({ ok: true }); });
  r.post('/profiles/:id/reset-pin', (req, res) => { const id = profId(req); needConfirm(req); svc.profiles.resetPin(id); audit(req, 'profile.reset-pin', id); res.json({ ok: true }); });

  r.get('/metadata/coverage', (_req, res) => void res.json(buildMetadataCoverage(library)));

  // Mantenimiento: solo cachés regenerables y copias de la propia base; nunca vídeos originales.
  r.post('/cache/clear', asyncH(async (req, res) => {
    if (bodyOf(req).confirm !== true) throw new HttpError(400, 'CONFIRM_REQUIRED', 'Confirma la limpieza con confirm: true.');
    const out = await svc.playback.cache.clearUnprotected();
    audit(req, 'cache.clear', 'playback-cache', `${out.removed} variantes, ${out.bytes} bytes, ${out.kept} protegidas`);
    res.json({ ok: true, removed: out.removed, bytes: out.bytes, kept: out.kept });
  }));
  r.post('/db/backup', (req, res) => {
    const file = path.join(svc.config.dataDir, 'backups', `novaplay-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    try {
      svc.db.backupTo(file);
    } catch (e) {
      audit(req, 'db.backup', file, e instanceof Error ? e.message : 'error', false);
      throw new HttpError(500, 'BACKUP_FAILED', 'No se pudo crear la copia de la base de datos.');
    }
    audit(req, 'db.backup', path.basename(file));
    res.json({ ok: true, file: path.relative(svc.config.dataDir, file) });
  });

  r.post('/logs/level', (req, res) => {
    const lvl = bodyOf(req).level;
    if (lvl !== 'debug' && lvl !== 'info' && lvl !== 'warn' && lvl !== 'error') throw new HttpError(400, 'INVALID_INPUT', 'Nivel inválido.');
    svc.logger.setLevel(lvl);
    audit(req, 'logs.level', undefined, lvl);
    res.json({ level: lvl });
  });

  r.use((_req, _res) => {
    throw new HttpError(404, 'NOT_FOUND', 'Ruta de administración no encontrada.');
  });
  return r;
}
