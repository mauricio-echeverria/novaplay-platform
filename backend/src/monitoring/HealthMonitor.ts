import fs from 'node:fs/promises';
import path from 'node:path';
import type { HealthCheckResult, HealthReport, HealthStatus } from '../contracts/admin.js';
import type { LibraryService } from '../library/library.service.js';
import type { MediaTools } from '../media/tools.js';
import { run as runTool } from '../media/tools.js';
import type { Db } from '../persistence/db.js';
import type { SessionManager } from '../sessions/SessionManager.js';
import type { MetricsCollector } from './MetricsCollector.js';

export interface HealthDeps {
  library: LibraryService;
  tools: MediaTools | null;
  db: Db;
  sessions: SessionManager;
  metrics: MetricsCollector;
  dataDir: string;
  scanIntervalSeconds: number;
  now?: () => number;
}

type Outcome = { status: HealthStatus; message: string; details?: Record<string, string | number | boolean | null> };
const RANK: Record<HealthStatus, number> = { healthy: 0, unknown: 1, degraded: 2, unhealthy: 3 };
const GB = 1024 ** 3;

/** Comprobaciones reales (leen, escriben, ejecutan): ninguna se limita a "el módulo existe". */
export class HealthMonitor {
  private cache: { at: number; report: HealthReport } | null = null;
  private toolCache = new Map<string, { at: number; r: HealthCheckResult }>();

  constructor(private readonly d: HealthDeps) {}

  private async timed(id: string, name: string, fn: () => Promise<Outcome>): Promise<HealthCheckResult> {
    const t0 = performance.now();
    let out: Outcome;
    try {
      out = await Promise.race([fn(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('tiempo de espera agotado (5 s)')), 5000).unref())]);
    } catch (err) {
      out = { status: 'unhealthy', message: (err as Error).message };
    }
    return { id, name, ...out, durationMs: Math.round(performance.now() - t0), checkedAt: (this.d.now ?? Date.now)() };
  }

  private async tool(id: string, name: string, bin: string | undefined): Promise<HealthCheckResult> {
    const hit = this.toolCache.get(id);
    const now = Date.now();
    if (hit && now - hit.at < 60_000) return hit.r;
    const r = await this.timed(id, name, async () => {
      if (!bin) return { status: 'unhealthy' as const, message: `${name} no está instalado (brew install ffmpeg). Sin él no hay miniaturas ni datos técnicos.` };
      const out = (await runTool(bin, ['-version'], { timeoutMs: 4000 })).toString('utf8').split('\n')[0] ?? '';
      const version = /version (\S+)/.exec(out)?.[1] ?? null;
      return { status: 'healthy' as const, message: `${name} responde${version ? ` (v${version})` : ''}.`, details: { version } };
    });
    this.toolCache.set(id, { at: now, r });
    return r;
  }

  async check(maxAgeMs = 8000): Promise<HealthReport> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < maxAgeMs) return this.cache.report;
    const { library, metrics, sessions, db } = this.d;
    const checks = await Promise.all([
      this.timed('api', 'API', async (): Promise<Outcome> => {
        const s = metrics.current();
        if (!s) return { status: 'unknown', message: 'Aún no hay muestras del bucle de eventos.' };
        const p99 = s.eventLoop.p99Ms;
        const status: HealthStatus = p99 < 100 ? 'healthy' : p99 < 500 ? 'degraded' : 'unhealthy';
        return { status, message: `Bucle de eventos: p99 ${p99} ms.`, details: { p99Ms: p99, meanMs: s.eventLoop.meanMs } };
      }),
      this.timed('library', 'Biblioteca', async (): Promise<Outcome> => {
        const st = library.getStats();
        await fs.access(library.mediaRoot);
        if (st.lastScanAt === null) return { status: 'unknown', message: 'Aún no se ha completado el primer escaneo.' };
        if (st.seriesCount === 0) return { status: 'degraded', message: 'La biblioteca no contiene series.', details: { series: 0 } };
        const stale = this.d.scanIntervalSeconds > 0 && now - st.lastScanAt > this.d.scanIntervalSeconds * 1000 * 10;
        return { status: stale ? 'degraded' : 'healthy', message: stale ? 'El último escaneo es antiguo.' : `${st.seriesCount} series, ${st.episodeCount} episodios.`, details: { series: st.seriesCount, episodes: st.episodeCount, issues: st.issueCount } };
      }),
      this.timed('storage', 'Almacenamiento', async (): Promise<Outcome> => {
        await fs.access(library.mediaRoot);
        const probe = path.join(this.d.dataDir, `.health-${process.pid}.tmp`);
        await fs.mkdir(this.d.dataDir, { recursive: true });
        await fs.writeFile(probe, 'ok');
        await fs.rm(probe, { force: true });
        const st = await fs.statfs(this.d.dataDir);
        const free = st.bavail * st.bsize;
        const pct = (free / (st.blocks * st.bsize)) * 100;
        const status: HealthStatus = free < 0.5 * GB ? 'unhealthy' : free < 2 * GB || pct < 5 ? 'degraded' : 'healthy';
        return { status, message: `Lectura de medios y escritura en data/ correctas; ${(free / GB).toFixed(1)} GB libres.`, details: { freeBytes: free, freePct: Math.round(pct * 10) / 10 } };
      }),
      this.tool('ffmpeg', 'FFmpeg', this.d.tools?.ffmpeg),
      this.tool('ffprobe', 'FFprobe', this.d.tools?.ffprobe),
      this.timed('sqlite', 'SQLite', async (): Promise<Outcome> => {
        db.get('SELECT 1 AS ok');
        db.transaction(() => {
          db.run('CREATE TEMP TABLE IF NOT EXISTS _hc (x INTEGER)');
          db.run('INSERT INTO _hc VALUES (1)');
          db.run('DELETE FROM _hc');
        });
        return { status: 'healthy', message: `Lectura y escritura correctas (esquema v${db.schemaVersion}, ${(db.sizeBytes() / 1024 / 1024).toFixed(1)} MB).`, details: { schema: db.schemaVersion, bytes: db.sizeBytes() } };
      }),
      this.timed('jobs', 'Cola multimedia', async (): Promise<Outcome> => {
        const q = library.media.jobs;
        const jobs = q.list(500);
        const stuck = jobs.find((j) => j.state === 'running' && j.startedAt !== null && now - j.startedAt > 10 * 60_000);
        const recentFailed = jobs.filter((j) => j.state === 'failed' && j.finishedAt && now - j.finishedAt < 3_600_000).length;
        const sum = q.summary();
        if (stuck) return { status: 'degraded', message: `El trabajo "${stuck.label}" lleva más de 10 min en ejecución.`, details: { running: sum.running, pending: sum.pending } };
        if (recentFailed > 5) return { status: 'degraded', message: `${recentFailed} trabajos fallaron en la última hora.`, details: { failedLastHour: recentFailed } };
        return { status: 'healthy', message: `${sum.running} en ejecución, ${sum.pending} pendientes${sum.deferredForPlayback ? ' (en pausa por reproducciones activas)' : ''}.`, details: { running: sum.running, pending: sum.pending, failedLastHour: recentFailed } };
      }),
      this.timed('sessions', 'Servicio de sesiones', async (): Promise<Outcome> => {
        const age = now - sessions.lastSweepAt;
        if (age > 60_000) return { status: 'unhealthy', message: `El mantenimiento de sesiones no se ejecuta desde hace ${Math.round(age / 1000)} s.` };
        const snap = sessions.snapshot().summary;
        return { status: 'healthy', message: `${snap.sessions} sesiones activas en ${snap.devices} dispositivos.`, details: { sessions: snap.sessions, devices: snap.devices } };
      }),
      this.timed('metrics', 'Colector de métricas', async (): Promise<Outcome> => {
        if (!metrics.running) return { status: 'unhealthy', message: 'El colector no está en ejecución.' };
        if (!metrics.isFresh()) return { status: 'degraded', message: 'La última muestra es antigua.' };
        return { status: 'healthy', message: `Muestreo cada ${metrics.intervalMs / 1000} s (${metrics.count} muestras).`, details: { samples: metrics.count } };
      }),
    ]);
    const status = checks.reduce<HealthStatus>((w, c) => (RANK[c.status] > RANK[w] ? c.status : w), 'healthy');
    const report = { status, checks };
    this.cache = { at: now, report };
    return report;
  }
}
