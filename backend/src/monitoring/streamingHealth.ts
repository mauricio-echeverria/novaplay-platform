import type { StreamingHealth, StreamIncidentDto } from '../contracts/admin.js';
import type { LibraryService } from '../library/library.service.js';
import type { Services } from '../services.js';

const p = (xs: number[], q: number): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))]!;
};

/** Agrega datos REALES de las fuentes existentes (sesiones, StreamStats, MetricsCollector, SQLite). Nada se simula. */
export function buildStreamingHealth(svc: Services, library: LibraryService, now = Date.now()): StreamingHealth {
  const snap = svc.sessions.snapshot();
  const m = svc.metrics.current();
  const t = svc.streams.totals();
  const since = now - 24 * 3_600_000;

  const modes = { direct: 0, remux: 0, audioTranscode: 0, videoTranscode: 0, unknown: 0 };
  for (const s of snap.streams) {
    if (s.mode === 'direct') modes.direct++;
    else if (s.mode === 'remux') modes.remux++;
    else if (s.mode === 'audio-transcode') modes.audioTranscode++;
    else if (s.mode === 'video-transcode') modes.videoTranscode++;
    else modes.unknown++;
  }

  const rows = svc.db.all<{ startup_ms: number | null; buffer_events: number; reconnects: number; cancelled_requests: number; errors: number; bytes: number; mode: string | null }>(
    'SELECT startup_ms, buffer_events, reconnects, cancelled_requests, errors, bytes, mode FROM playbacks WHERE started_at >= ?',
    since,
  );
  const startups = rows.map((r) => r.startup_ms).filter((v): v is number => typeof v === 'number');
  const byMode: Record<string, number> = {};
  for (const r of rows) byMode[r.mode ?? 'desconocido'] = (byMode[r.mode ?? 'desconocido'] ?? 0) + 1;
  const sum = (k: 'buffer_events' | 'reconnects' | 'cancelled_requests' | 'errors' | 'bytes') => rows.reduce((a, r) => a + (r[k] ?? 0), 0);

  const label = (id: string | null): string | null => {
    if (!id) return null;
    const e = library.getEpisode(id);
    return e ? (e.movie ? `${e.seriesName} (película)` : `${e.seriesName} · T${e.season} E${e.number}`) : null;
  };
  const devices = new Map(svc.sessions.knownDevices().map((d) => [d.id, d.name]));
  const incidents: StreamIncidentDto[] = svc.incidents.list(60, since).map((i) => ({
    id: i.id, ts: i.ts, kind: i.kind, severity: i.severity, code: i.code, message: i.message,
    deviceName: i.deviceId ? (devices.get(i.deviceId) ?? 'Dispositivo') : null, playbackId: i.playbackId, episodeLabel: label(i.episodeId), route: i.route,
    repeats: typeof i.detail?.repeats === 'number' ? i.detail.repeats : 1,
  }));

  const jobs = svc.playback.jobList();
  const st = svc.playback.stats();
  return {
    generatedAt: now,
    live: {
      concurrentPlaybacks: snap.summary.concurrentPlaybacks, peakConcurrentPlaybacks: snap.summary.peakConcurrentPlaybacks, devices: snap.summary.devices,
      sessions: snap.summary.sessions, buffering: snap.summary.buffering, totalBps: snap.summary.attributableBps, bytesSinceBoot: t.bytesSent, activeTransfers: t.active,
    },
    streams: snap.streams,
    modes,
    server: {
      cpuTotalPct: m?.cpu.totalPct ?? null, cpuProcessPct: m?.cpu.processPct ?? null, memoryUsedPct: m?.memory.usedPct ?? 0,
      rssBytes: m?.memory.rss ?? process.memoryUsage().rss, heapUsedBytes: m?.memory.heapUsed ?? process.memoryUsage().heapUsed, eventLoopP99Ms: m?.eventLoop.p99Ms ?? 0,
    },
    transfers: { requests: t.requests, status206: t.status206, status200: t.status200, status416: t.status416, cancelled: t.aborted, errors: t.errors, ttfbAvgMs: t.ttfbAvgMs, ttfbP95Ms: t.ttfbP95Ms },
    last24h: {
      playbacks: rows.length, startupSamples: startups.length,
      startupAvgMs: startups.length ? Math.round(startups.reduce((a, b) => a + b, 0) / startups.length) : null, startupP95Ms: p(startups, 0.95),
      bufferEvents: sum('buffer_events'), reconnects: sum('reconnects'), cancelledRequests: sum('cancelled_requests'), playerErrors: sum('errors'), bytes: sum('bytes'), byMode,
    },
    jobs: { running: st.running, queued: st.queued, cancelledSinceBoot: st.cancelled, list: jobs.map((j) => ({ episodeLabel: label(j.episodeId) ?? j.episodeId, mode: j.mode, state: j.state, progress: j.progress, speed: j.speed })) },
    incidents,
    incidentCounts24h: svc.incidents.countByKind(since),
  };
}
