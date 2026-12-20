import fs from 'node:fs';
import path from 'node:path';
import type { JobDto, LiveBundle, OverviewResponse } from './contracts/admin.js';
import { Analytics } from './analytics/Analytics.js';
import type { Config } from './config.js';
import type { LibraryService } from './library/library.service.js';
import { ArtworkAdmin } from './library/artwork/ArtworkAdmin.js';
import { TmdbClient } from './library/artwork/tmdb/TmdbClient.js';
import { TmdbService } from './library/artwork/tmdb/TmdbService.js';
import { Logger } from './logging/Logger.js';
import { HealthMonitor } from './monitoring/HealthMonitor.js';
import { LiveHub } from './monitoring/LiveHub.js';
import { MetricsCollector } from './monitoring/MetricsCollector.js';
import { StorageMonitor } from './monitoring/StorageMonitor.js';
import { Db } from './persistence/db.js';
import { AdminAuth } from './security/AdminAuth.js';
import { RateLimiter } from './security/rateLimit.js';
import { SessionManager } from './sessions/SessionManager.js';
import { StreamStats } from './streaming/StreamStats.js';
import { StreamIncidents } from './streaming/StreamIncidents.js';
import { ProfileService } from './profiles/ProfileService.js';
import { ConnectService } from './connect/ConnectService.js';
import { MetadataStore } from './library/metadata/MetadataStore.js';
import { DuplicateScanner } from './monitoring/duplicates.js';
import { buildIntegrity } from './monitoring/integrity.js';
import { AppBackup } from './backup/AppBackup.js';
import type { IntegrityReport } from './contracts/admin.js';
import { PlaybackCache } from './playback/PlaybackCache.js';
import { PlaybackEngine } from './playback/PlaybackEngine.js';
import { SegmentService, type EpisodeRef } from './smartskip/SegmentService.js';

export interface Services {
  config: Config;
  logger: Logger;
  db: Db;
  auth: AdminAuth;
  sessions: SessionManager;
  streams: StreamStats;
  incidents: StreamIncidents;
  metrics: MetricsCollector;
  storage: StorageMonitor;
  health: HealthMonitor;
  analytics: Analytics;
  live: LiveHub;
  artworkAdmin: ArtworkAdmin;
  tmdb: TmdbService;
  metadata: MetadataStore;
  profiles: ProfileService;
  connect: ConnectService;
  duplicates: DuplicateScanner;
  appBackup: AppBackup;
  integrity: { last: IntegrityReport | null; run(deep: boolean): Promise<IntegrityReport> };
  playback: PlaybackEngine;
  segments: SegmentService;
  sessionLimiter: RateLimiter;
  startedAt: number;
  version: string;
  liveBundle(): LiveBundle;
  overview(): Promise<OverviewResponse>;
  /** Arranca temporizadores (muestreo, mantenimiento). Los tests no lo llaman: sin temporizadores colgados. */
  start(): void;
  stop(): void;
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Mensajes del ciclo de vida de trabajos hacia el registro estructurado. */
export function jobStateLogger(logger: Logger) {
  return (j: JobDto) => {
    if (j.state === 'failed') logger.warn('jobs', `Trabajo fallido: ${j.label}`, { type: j.type, series: j.seriesName ?? j.seriesId, error: j.error, attempts: j.attempts });
    else if (j.state === 'completed' && (j.type === 'artwork' || j.type === 'artwork-regenerate' || j.type === 'artwork-candidates' || j.type === 'scan')) {
      logger.info(j.type.startsWith('artwork') ? 'artwork' : 'library', `${j.label} completado`, { series: j.seriesName ?? j.seriesId, runMs: j.runMs });
    } else if (j.state === 'running' && j.type !== 'probe' && j.type !== 'thumbnail') logger.debug('jobs', `Iniciado: ${j.label}`, { series: j.seriesName ?? j.seriesId });
  };
}

export function createServices(config: Config, library: LibraryService, existingLogger?: Logger): Services {
  const logger =
    existingLogger ??
    new Logger({ dir: undefined, level: config.logLevel, console: false, pathAliases: [[config.projectRoot, '<proyecto>']] });
  const db = new Db(config.dbPath);
  const version = readVersion();
  const startedAt = Date.now();

  const auth = new AdminAuth({
    credentialFile: config.adminFile,
    envHash: config.adminPasswordHash,
    idleMs: config.adminIdleMinutes * 60_000,
    db,
    onEvent: (level, msg, ctx) => logger.log(level, 'admin', msg, ctx),
  });

  const playback = new PlaybackEngine({
    tools: library.media.tools,
    cache: new PlaybackCache(config.playbackCacheDir, config.playbackCacheMaxBytes),
    encoderPref: config.playbackEncoder,
    concurrency: config.playbackConcurrency,
    resolveEpisode: (id) => {
      const r = library.resolveEpisodeFile(id);
      return r ? { absPath: r.absPath, ext: r.episode.extension } : undefined;
    },
    log: (level, msg, ctx) => {
      logger[level]('playback', msg, ctx);
      if (msg.startsWith('Falló la preparación')) incidents.record({ kind: 'prepare-failed', severity: 'error', code: 'PREPARE_FAILED', message: String(ctx?.error ?? msg), episodeId: String(ctx?.episode ?? '') || undefined, detail: { mode: msg } });
    },
  });

  const sessions = new SessionManager({
    db,
    timeoutSeconds: config.sessionTimeoutSeconds,
    lookup: (episodeId) => {
      const e = library.getEpisode(episodeId);
      if (!e) return undefined;
      const s = library.getSeries(e.seriesId);
      return {
        id: e.id, seriesId: e.seriesId, seriesName: e.seriesName, season: e.season, number: e.number, title: e.title,
        movie: e.movie, posterUrl: s?.posterUrl ?? library.getMovie(e.seriesId)?.posterUrl ?? null, thumbnailUrl: e.thumbnailUrl, durationSeconds: e.media?.durationSeconds ?? null,
        nominalBitrate: e.media?.bitrate ?? null, width: e.media?.width ?? null, height: e.media?.height ?? null,
        videoCodec: e.media?.videoCodec ?? null, audioCodec: e.media?.audioCodec ?? null, container: e.media?.container ?? null,
      };
    },
    onEvent: (type, detail) => {
      if (type === 'play' || type === 'finish' || type === 'connect' || type === 'disconnect') logger.debug('sessions', `Evento ${type}`, detail);
      if (type === 'error') {
        logger.warn('playback', 'Error de reproducción notificado por el reproductor', detail);
        const unavailable = String(detail.message ?? '').startsWith('unavailable');
        incidents.record({ kind: unavailable ? 'unavailable' : 'player-error', severity: unavailable ? 'warn' : 'error', code: unavailable ? 'UNAVAILABLE' : 'PLAYER_ERROR', message: String(detail.message ?? ''), deviceId: String(detail.deviceId ?? ''), playbackId: String(detail.playbackId ?? ''), episodeId: String(detail.episodeId ?? '') });
      }
      if (type === 'reconnect') {
        incidents.record({ kind: 'reconnect', severity: 'info', code: 'RECONNECT', message: String(detail.message ?? ''), deviceId: String(detail.deviceId ?? ''), playbackId: String(detail.playbackId ?? ''), episodeId: String(detail.episodeId ?? ''), detail: { attempt: detail.value ?? null } });
      }
    },
  });

  const incidents = new StreamIncidents(db);
  const streams = new StreamStats((pb, n) => sessions.recordBytes(pb, n), (pb, o) => sessions.recordRequestOutcome(pb, o));
  // Los trabajos pesados (miniaturas/carátulas) ceden ante la reproducción y ante la preparación de variantes compatibles.
  library.media.setPlaybackProbe(() => sessions.activePlaybackCount() > 0 || playback.stats().running > 0);

  const live = new LiveHub();
  const jobsSummary = () => {
    const s = library.media.jobs.summary();
    return { pending: s.pending, running: s.running, failed: s.failed };
  };
  const streamingDto = (): OverviewResponse['streaming'] => {
    const t = streams.totals();
    return { requests: t.requests, status200: t.status200, status206: t.status206, status416: t.status416, aborted: t.aborted, errors: t.errors, active: t.active, bytesSent: t.bytesSent, ttfbAvgMs: t.ttfbAvgMs, ttfbP95Ms: t.ttfbP95Ms, latencyAvgMs: t.latencyAvgMs };
  };

  const metrics = new MetricsCollector({
    db,
    intervalMs: config.metricsIntervalMs,
    minuteDays: config.retention.minuteDays,
    hourDays: config.retention.hourDays,
    version,
    onSample: () => live.broadcast(liveBundle),
    deps: {
      homeflixBytes: () => streams.bytesSent,
      playback: () => {
        const sum = sessions.snapshot().summary;
        return { active: sum.concurrentPlaybacks, sessions: sum.sessions, devices: sum.devices };
      },
    },
    log: (level, msg) => logger.log(level, 'metrics', msg),
  });

  const liveBundle = (): LiveBundle => ({ ts: Date.now(), metrics: metrics.current(), sessions: sessions.snapshot(), jobs: jobsSummary(), streaming: streamingDto() });
  const profiles = new ProfileService({
    db,
    seriesExists: (id) => !!library.getSeries(id) || !!library.getMovie(id),
    lookupEpisode: (id) => {
      const e = library.getEpisode(id);
      return e ? { seriesId: e.seriesId, seriesName: e.seriesName, season: e.season, number: e.number, title: e.title, durationSeconds: e.media?.durationSeconds ?? null } : null;
    },
    log: (level, msg, ctx) => logger[level]('profiles', msg, ctx),
  });
  const connect = new ConnectService({ db, profiles, contentStatus: (id) => { const e = library.getEpisode(id); return !e ? 'missing' : e.available ? 'ok' : 'unavailable'; }, audit: (ip, action, ok, target, detail) => auth.audit(ip, action, ok, target, detail), log: (level, msg, ctx) => logger[level]('connect', msg, ctx) });
  sessions.setProfileLookup((deviceId) => profiles.profileOnDevice(deviceId));
  const metadataStore = new MetadataStore(config.mediaRoot, path.join(config.dataDir, 'metadata-history'), Date.now, config.moviesRoot);
  const duplicates = new DuplicateScanner(library, path.join(config.dataDir, 'hash-cache.json'), path.join(config.dataDir, 'duplicates.json'), () => sessions.activePlaybackCount() > 0 || playback.stats().running > 0);
  const { adminPasswordHash: _omit, tmdb: tmdbCfg, ...safeConfigBase } = config;
  // El token de TMDB jamás se incluye en copias de seguridad ni en nada que se serialice.
  const safeConfig = { ...safeConfigBase, tmdb: { ...tmdbCfg, token: null } };
  const appBackup = new AppBackup({ library, db, mediaRoot: config.mediaRoot, dataDir: config.dataDir, backupsDir: path.join(config.dataDir, 'backups'), config: safeConfig, version: readVersion(), seriesDir: (id) => metadataStore.seriesDir(id) });
  const storage = new StorageMonitor({
    mediaRoot: config.mediaRoot,
    generatedArtworkDir: config.generatedArtworkDir,
    thumbnailsDir: config.thumbnailsDir,
    mediaInfoDir: config.mediaInfoDir,
    playbackCacheDir: config.playbackCacheDir,
    dataDir: config.dataDir,
    backupsDir: path.join(config.dataDir, 'backups'),
    logsDir: config.logsDir,
    dbSize: () => db.sizeBytes(),
    inventory: () =>
      library.listSeries().map((s) => {
        const d = library.getSeries(s.id);
        const seasons = (d?.seasons ?? []).map((se) => ({ season: se.number, episodes: se.episodes.length, bytes: se.episodes.reduce((b, e) => b + e.sizeBytes, 0) }));
        return { seriesId: s.id, name: s.name, episodes: s.episodeCount, bytes: seasons.reduce((a, x) => a + x.bytes, 0), seasons };
      }).concat(library.listMovies().map((m) => ({ seriesId: m.id, name: `${m.title} (película)`, episodes: 1, bytes: m.sizeBytes, seasons: [{ season: 1, episodes: 1, bytes: m.sizeBytes }], kind: 'movie' as const }))),
    emptyFiles: () => library.listMovies().filter((m) => m.sizeBytes === 0).length + library.listSeries().reduce((n, s) => n + (library.getSeries(s.id)?.seasons.reduce((a, se) => a + se.episodes.filter((e) => e.sizeBytes === 0).length, 0) ?? 0), 0),
    duplicateBytes: () => duplicates.status().report?.reclaimableBytes ?? null,
  });

  const health = new HealthMonitor({ library, tools: library.media.tools, db, sessions, metrics, dataDir: config.dataDir, scanIntervalSeconds: config.scanIntervalSeconds });
  const analytics = new Analytics({
    db,
    seriesName: (id) => library.getSeries(id)?.name ?? library.getMovie(id)?.title ?? null,
    isMovie: (id) => !!library.getMovie(id),
    episodeLabel: (id) => {
      const e = library.getEpisode(id);
      return e ? (e.movie ? `${e.seriesName} (película)` : `${e.seriesName} · T${e.season} E${e.number}`) : null;
    },
  });

  const integrity = {
    last: null as IntegrityReport | null,
    async run(deep: boolean) {
      const r = await buildIntegrity(library, (id) => metadataStore.seriesDir(id), { deep, previous: integrity.last });
      integrity.last = r;
      if (r.totals.empty + r.totals.missing + r.totals.unreadable + r.totals.probeErrors > 0) logger.warn('library', 'Archivos con problemas de integridad', { empty: r.totals.empty, missing: r.totals.missing, unreadable: r.totals.unreadable, probeErrors: r.totals.probeErrors });
      return r;
    },
  };
  const ref = (e: import('./library/types.js').EpisodeDto): EpisodeRef => ({ id: e.id, seriesId: e.seriesId, season: e.season, number: e.number, title: e.title, durationSeconds: e.media?.durationSeconds ?? null, sizeBytes: e.sizeBytes, playable: e.available });
  const segments = new SegmentService({
    db,
    ffmpeg: library.media.tools?.ffmpeg ?? null,
    ffprobe: library.media.tools?.ffprobe ?? null,
    seriesEpisodes: (id) => { const s = library.getSeries(id); return s ? s.seasons.flatMap((se) => se.episodes.map(ref)) : null; },
    seriesName: (id) => library.getSeries(id)?.name ?? null,
    allSeriesIds: () => library.listSeries().map((s) => s.id),
    episode: (id) => { const f = library.resolveEpisodeFile(id); return f ? { ...ref(f.episode), absPath: f.absPath } : null; },
    playbackBusy: () => sessions.activePlaybackCount() > 0 || playback.stats().running > 0,
    log: (level, msg, ctx) => logger[level]('segments', msg, ctx),
  });
  const timers: NodeJS.Timeout[] = [];
  let started = false;
  const svc: Services = {
    config, logger, db, auth, sessions, streams, incidents, metrics, storage, health, analytics, live,
    artworkAdmin: new ArtworkAdmin(library),
    tmdb: new TmdbService(library, new TmdbClient({ token: config.tmdb.token, apiBase: config.tmdb.apiBase, imageBase: config.tmdb.imageBase }), config.tmdb.dir, (level, msg, extra) => logger[level]('artwork', msg, extra)),
    metadata: metadataStore,
    profiles, connect,
    duplicates,
    appBackup,
    integrity,
    playback, segments,
    sessionLimiter: new RateLimiter(240, 60_000),
    startedAt, version, liveBundle,
    async overview() {
      const stats = library.getStats();
      const st = storage.get() ?? (await storage.refresh().catch(() => null));
      const eps = library.listSeries().reduce((a, s) => a + s.episodeCount, 0);
      const thumbs = library.listSeries().reduce((a, s) => a + (library.getSeries(s.id)?.seasons.reduce((b, se) => b + se.episodes.filter((e) => e.thumbnailUrl).length, 0) ?? 0), 0);
      const report = await health.check();
      return {
        server: { status: 'ok', version, startedAt, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) },
        metrics: metrics.current(), storage: st, sessions: sessions.snapshot().summary,
        library: { series: stats.seriesCount, episodes: stats.episodeCount, movies: stats.movieCount, thumbnails: thumbs, episodesTotal: eps, lastScanAt: stats.lastScanAt },
        jobs: jobsSummary(), recentErrors: logger.recentErrors(24 * 3_600_000), health: report.status, streaming: streamingDto(),
      };
    },
    start() {
      if (started) return;
      started = true;
      metrics.start();
      void playback.init().catch((e: Error) => logger.warn('playback', `No se pudo preparar la caché de reproducción: ${e.message}`));
      const every = (ms: number, fn: () => void) => {
        const t = setInterval(() => {
          try {
            fn();
          } catch (err) {
            logger.warn('services', `Mantenimiento fallido: ${(err as Error).message}`);
          }
        }, ms);
        t.unref();
        timers.push(t);
      };
      every(5000, () => sessions.tick());
      every(5000, () => sessions.flush());
      every(60_000, () => auth.sweep());
      every(3_600_000, () => {
        const n = metrics.prune();
        analytics.prune(config.retention.eventDays);
        incidents.prune(config.retention.eventDays);
        void logger.prune();
        if (n > 0) logger.debug('services', `Retención: ${n} filas de métricas eliminadas`);
      });
      // 1 min después del arranque: primera pasada de retención (sin trabajo pesado durante el inicio)
      const first = setTimeout(() => {
        metrics.prune();
        analytics.prune(config.retention.eventDays);
        void logger.prune();
        void storage.refresh();
      }, 60_000);
      first.unref();
      timers.push(first);
      // El SSE emite al ritmo del colector (una muestra → una difusión compartida).
    },
    stop() {
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
      started = false;
      live.closeAll();
      connect.shutdown();
      metrics.stop();
      sessions.shutdown();
      playback.shutdown();
      void logger.flush();
      db.close();
    },
  };
  return svc;
}
