import { monitorEventLoopDelay } from 'node:perf_hooks';
import os from 'node:os';
import type { HistoryPoint, HistoryRange, HistoryResponse, MetricsSample, SystemInfo } from '../contracts/admin.js';
import type { Db } from '../persistence/db.js';
import { aggregateCpu, cpuTimes, exec, lanInterfaces, readBattery, readMemory, readNetwork, type CpuTimes, type MemReading, type NetCounters } from './sources.js';

export interface CollectorDeps {
  now: () => number;
  cpus: () => CpuTimes[];
  processCpuMicros: () => number;
  readNet: () => Promise<NetCounters | null>;
  readMem: () => Promise<MemReading>;
  /** bytes enviados por /api/stream desde el inicio. */
  homeflixBytes: () => number;
  playback: () => { active: number; sessions: number; devices: number };
  rss: () => { rss: number; heapUsed: number; heapTotal: number; external: number };
}

export interface CollectorOptions {
  db: Db;
  intervalMs: number;
  minuteDays: number;
  hourDays: number;
  version: string;
  deps?: Partial<CollectorDeps>;
  onSample?: (s: MetricsSample) => void;
  log?: (level: 'debug' | 'warn', msg: string) => void;
}

interface Acc {
  minute: number;
  n: number;
  cpuSum: number;
  cpuN: number;
  cpuMax: number;
  procSum: number;
  procN: number;
  memSum: number;
  rssMax: number;
  heapMax: number;
  inSum: number;
  inN: number;
  outSum: number;
  outN: number;
  hfSum: number;
  hfBytes: number;
  streamsMax: number;
  sessionsMax: number;
  lagSum: number;
}

const MEM_CACHE_MS = 8000;
const MAX_RING = 3600;
const HISTORY_COLS = 'ts, cpu_avg, cpu_max, proc_cpu, mem_used_pct, rss, net_in_bps, net_out_bps, hf_out_bps, hf_bytes, streams_max, sessions_max';

/**
 * Un único muestreador compartido (no uno por navegador). CPU/red se calculan SIEMPRE con deltas entre muestras
 * reales; lo que el sistema no entrega sin privilegios queda en null y se documenta en `unavailable`.
 */
export class MetricsCollector {
  private readonly deps: CollectorDeps;
  private readonly ring: MetricsSample[] = [];
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private prevCpu: CpuTimes[] = [];
  private prevProc = 0;
  private prevAt = 0;
  private prevNet: { at: number; c: NetCounters } | null = null;
  private prevHf = 0;
  private mem: { at: number; r: MemReading } = { at: 0, r: { availableBytes: null, swapTotalBytes: null, swapUsedBytes: null } };
  private battery: { at: number; v: Awaited<ReturnType<typeof readBattery>> } = { at: 0, v: null };
  private acc: Acc | null = null;
  private readonly loop: ReturnType<typeof monitorEventLoopDelay> = monitorEventLoopDelay({ resolution: 20 });
  private lastSampleAt = 0;
  private readonly startedAt: number;
  private sampleCount = 0;

  constructor(private readonly opts: CollectorOptions) {
    this.deps = {
      now: Date.now,
      cpus: () => cpuTimes(),
      processCpuMicros: () => {
        const u = process.cpuUsage();
        return u.user + u.system;
      },
      readNet: readNetwork,
      readMem: readMemory,
      homeflixBytes: () => 0,
      playback: () => ({ active: 0, sessions: 0, devices: 0 }),
      rss: () => {
        const m = process.memoryUsage();
        return { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external };
      },
      ...opts.deps,
    };
    this.startedAt = this.deps.now();
  }

  start(): void {
    if (this.timer) return;
    this.loop.enable();
    this.prevCpu = this.deps.cpus();
    this.prevProc = this.deps.processCpuMicros();
    this.prevAt = this.deps.now();
    this.prevHf = this.deps.homeflixBytes();
    void this.sample();
    this.timer = setInterval(() => void this.sample(), this.opts.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.loop.disable();
    this.flushMinute();
  }

  get lastSampleTs(): number {
    return this.lastSampleAt;
  }
  get running(): boolean {
    return this.timer !== null;
  }
  get intervalMs(): number {
    return this.opts.intervalMs;
  }
  get count(): number {
    return this.sampleCount;
  }

  current(): MetricsSample | null {
    return this.ring[this.ring.length - 1] ?? null;
  }

  /** Toma una muestra. Pública para pruebas deterministas (dependencias inyectadas). */
  async sample(): Promise<MetricsSample> {
    if (this.busy) return this.current()!;
    this.busy = true;
    try {
      const now = this.deps.now();
      const dt = Math.max(0.001, (now - this.prevAt) / 1000);

      const cpus = this.deps.cpus();
      const cpu = aggregateCpu(this.prevCpu, cpus);
      this.prevCpu = cpus;

      const proc = this.deps.processCpuMicros();
      const procDelta = proc - this.prevProc;
      this.prevProc = proc;
      const cores = Math.max(1, os.availableParallelism?.() ?? cpus.length ?? 1);
      const coreMultiple = this.prevAt && procDelta >= 0 ? Math.round((procDelta / 1e6 / dt) * 1000) / 10 : null;
      const procPct = coreMultiple === null ? null : Math.round((coreMultiple / cores) * 10) / 10;
      this.prevAt = now;

      if (now - this.mem.at > MEM_CACHE_MS) this.mem = { at: now, r: await this.deps.readMem() };
      const net = await this.deps.readNet();
      let inBps: number | null = null;
      let outBps: number | null = null;
      if (net && this.prevNet) {
        const ndt = Math.max(0.001, (now - this.prevNet.at) / 1000);
        const di = net.inBytes - this.prevNet.c.inBytes;
        const dout = net.outBytes - this.prevNet.c.outBytes;
        if (di >= 0 && dout >= 0) {
          inBps = Math.round(di / ndt);
          outBps = Math.round(dout / ndt);
        }
      }
      this.prevNet = net ? { at: now, c: net } : null;

      const hf = this.deps.homeflixBytes();
      const hfBps = Math.max(0, Math.round((hf - this.prevHf) / dt));
      this.prevHf = hf;

      const totalMem = os.totalmem();
      const available = this.mem.r.availableBytes;
      const used = available !== null ? Math.max(0, totalMem - available) : totalMem - os.freemem();
      const m = this.deps.rss();
      const load = os.loadavg();
      // El histograma incluye la resolución del temporizador (20 ms) en cada valor: se resta para obtener el retraso real.
      const lagOf = (ns: number) => Math.max(0, Math.round((ns / 1e6 - 20) * 10) / 10);
      const lag = { meanMs: this.loop.count ? lagOf(this.loop.mean) : 0, p99Ms: this.loop.count ? lagOf(this.loop.percentile(99)) : 0 };
      this.loop.reset();

      const sample: MetricsSample = {
        ts: now,
        cpu: { totalPct: cpu.total, perCore: cpu.perCore, processPct: procPct, processCoreMultiple: coreMultiple, load: [load[0]!, load[1]!, load[2]!] },
        memory: {
          totalBytes: totalMem, availableBytes: available, usedBytes: used, usedPct: Math.round((used / totalMem) * 1000) / 10,
          rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external,
          swapTotalBytes: this.mem.r.swapTotalBytes, swapUsedBytes: this.mem.r.swapUsedBytes === null ? null : Math.round(this.mem.r.swapUsedBytes),
        },
        network: { inBps, outBps, homeflixOutBps: hfBps, ifaceInBytes: net?.inBytes ?? null, ifaceOutBytes: net?.outBytes ?? null, homeflixBytes: hf },
        eventLoop: lag,
        playback: this.deps.playback(),
      };
      this.ring.push(sample);
      if (this.ring.length > MAX_RING) this.ring.splice(0, this.ring.length - MAX_RING);
      this.lastSampleAt = now;
      this.sampleCount++;
      this.accumulate(sample);
      this.opts.onSample?.(sample);
      return sample;
    } finally {
      this.busy = false;
    }
  }

  // ── agregación y persistencia ──────────────────────────────────────────────
  private accumulate(s: MetricsSample): void {
    const minute = Math.floor(s.ts / 60_000) * 60;
    if (this.acc && this.acc.minute !== minute) this.flushMinute();
    const a = (this.acc ??= {
      minute, n: 0, cpuSum: 0, cpuN: 0, cpuMax: 0, procSum: 0, procN: 0, memSum: 0, rssMax: 0, heapMax: 0, inSum: 0, inN: 0, outSum: 0, outN: 0,
      hfSum: 0, hfBytes: 0, streamsMax: 0, sessionsMax: 0, lagSum: 0,
    });
    a.n++;
    if (s.cpu.totalPct !== null) {
      a.cpuSum += s.cpu.totalPct;
      a.cpuN++;
      a.cpuMax = Math.max(a.cpuMax, s.cpu.totalPct);
    }
    if (s.cpu.processPct !== null) {
      a.procSum += s.cpu.processPct;
      a.procN++;
    }
    a.memSum += s.memory.usedPct;
    a.rssMax = Math.max(a.rssMax, s.memory.rss);
    a.heapMax = Math.max(a.heapMax, s.memory.heapUsed);
    if (s.network.inBps !== null) {
      a.inSum += s.network.inBps;
      a.inN++;
    }
    if (s.network.outBps !== null) {
      a.outSum += s.network.outBps;
      a.outN++;
    }
    a.hfSum += s.network.homeflixOutBps;
    a.hfBytes += s.network.homeflixOutBps * (this.opts.intervalMs / 1000);
    a.streamsMax = Math.max(a.streamsMax, s.playback.active);
    a.sessionsMax = Math.max(a.sessionsMax, s.playback.sessions);
    a.lagSum += s.eventLoop.meanMs;
  }

  /** Escribe el minuto cerrado y actualiza la hora en curso (un único lote por minuto). */
  flushMinute(): void {
    const a = this.acc;
    this.acc = null;
    if (!a || a.n === 0) return;
    const n = a.n;
    try {
      this.opts.db.transaction(() => {
        this.opts.db.run(
          `INSERT OR REPLACE INTO metrics_minute (ts, samples, cpu_avg, cpu_max, proc_cpu, mem_used_pct, rss, heap_used, net_in_bps, net_out_bps, hf_out_bps, hf_bytes, streams_max, sessions_max, lag_ms)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          a.minute, n, a.cpuN ? a.cpuSum / a.cpuN : null, a.cpuN ? a.cpuMax : null, a.procN ? a.procSum / a.procN : null, a.memSum / n, a.rssMax, a.heapMax,
          a.inN ? a.inSum / a.inN : null, a.outN ? a.outSum / a.outN : null, a.hfSum / n, Math.round(a.hfBytes), a.streamsMax, a.sessionsMax, a.lagSum / n,
        );
        const hour = Math.floor(a.minute / 3600) * 3600;
        this.opts.db.run(
          `INSERT OR REPLACE INTO metrics_hour (ts, samples, cpu_avg, cpu_max, proc_cpu, mem_used_pct, rss, heap_used, net_in_bps, net_out_bps, hf_out_bps, hf_bytes, streams_max, sessions_max, lag_ms)
           SELECT ?, SUM(samples), AVG(cpu_avg), MAX(cpu_max), AVG(proc_cpu), AVG(mem_used_pct), MAX(rss), MAX(heap_used), AVG(net_in_bps), AVG(net_out_bps), AVG(hf_out_bps), SUM(hf_bytes), MAX(streams_max), MAX(sessions_max), AVG(lag_ms)
           FROM metrics_minute WHERE ts >= ? AND ts < ?`,
          hour, hour, hour + 3600,
        );
      });
    } catch (err) {
      this.opts.log?.('warn', `No se pudo guardar el agregado de métricas: ${(err as Error).message}`);
    }
  }

  /** Aplica la retención configurable. Devuelve filas eliminadas. */
  prune(now = this.deps.now()): number {
    const db = this.opts.db;
    const minCut = Math.floor(now / 1000) - this.opts.minuteDays * 86400;
    const hourCut = Math.floor(now / 1000) - this.opts.hourDays * 86400;
    const before = (db.get<{ c: number }>('SELECT (SELECT COUNT(*) FROM metrics_minute) + (SELECT COUNT(*) FROM metrics_hour) AS c')?.c ?? 0);
    db.run('DELETE FROM metrics_minute WHERE ts < ?', minCut);
    db.run('DELETE FROM metrics_hour WHERE ts < ?', hourCut);
    const after = (db.get<{ c: number }>('SELECT (SELECT COUNT(*) FROM metrics_minute) + (SELECT COUNT(*) FROM metrics_hour) AS c')?.c ?? 0);
    return before - after;
  }

  // ── historial ──────────────────────────────────────────────────────────────
  history(range: HistoryRange): HistoryResponse {
    const now = this.deps.now();
    const spans: Record<HistoryRange, number> = { '1h': 3600, '6h': 6 * 3600, '24h': 86400, '7d': 7 * 86400, '30d': 30 * 86400 };
    const span = spans[range];
    const from = Math.floor(now / 1000) - span;
    if (range === '1h') {
      const step = Math.max(Math.round(this.opts.intervalMs / 1000), 1);
      const bucket = Math.max(step, 12); // ≤ 300 puntos
      const groups = new Map<number, MetricsSample[]>();
      for (const s of this.ring) {
        if (s.ts / 1000 < from) continue;
        const k = Math.floor(s.ts / 1000 / bucket) * bucket;
        (groups.get(k) ?? groups.set(k, []).get(k)!).push(s);
      }
      const avg = (xs: Array<number | null>) => {
        const v = xs.filter((x): x is number => x !== null);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
      };
      const points: HistoryPoint[] = [...groups].map(([t, ss]) => ({
        t,
        cpu: avg(ss.map((s) => s.cpu.totalPct)),
        cpuMax: ss.reduce<number | null>((m, s) => (s.cpu.totalPct === null ? m : Math.max(m ?? 0, s.cpu.totalPct)), null),
        procCpu: avg(ss.map((s) => s.cpu.processPct)),
        memPct: avg(ss.map((s) => s.memory.usedPct)),
        rss: avg(ss.map((s) => s.memory.rss)),
        netIn: avg(ss.map((s) => s.network.inBps)),
        netOut: avg(ss.map((s) => s.network.outBps)),
        hfOut: avg(ss.map((s) => s.network.homeflixOutBps)),
        hfBytes: ss.reduce((a, s) => a + s.network.homeflixOutBps * (this.opts.intervalMs / 1000), 0),
        streams: Math.max(...ss.map((s) => s.playback.active)),
        sessions: Math.max(...ss.map((s) => s.playback.sessions)),
      }));
      return { range, bucketSeconds: bucket, from, to: Math.floor(now / 1000), source: 'memory', points };
    }
    const useHour = range === '30d';
    const table = useHour ? 'metrics_hour' : 'metrics_minute';
    const bucket = range === '6h' ? 60 : range === '24h' ? 300 : range === '7d' ? 1800 : 3600;
    const rows = this.opts.db.all<Record<string, number | null>>(
      `SELECT (ts / ?) * ? AS t, AVG(cpu_avg) AS cpu, MAX(cpu_max) AS cpuMax, AVG(proc_cpu) AS procCpu, AVG(mem_used_pct) AS memPct, MAX(rss) AS rss,
              AVG(net_in_bps) AS netIn, AVG(net_out_bps) AS netOut, AVG(hf_out_bps) AS hfOut, SUM(hf_bytes) AS hfBytes, MAX(streams_max) AS streams, MAX(sessions_max) AS sessions
       FROM ${table} WHERE ts >= ? GROUP BY t ORDER BY t`,
      bucket, bucket, from,
    );
    return { range, bucketSeconds: bucket, from, to: Math.floor(now / 1000), source: useHour ? 'hour' : 'minute', points: rows as unknown as HistoryPoint[] };
  }

  // ── información estática ───────────────────────────────────────────────────
  async systemInfo(startedAt: number): Promise<SystemInfo> {
    const cpus = os.cpus();
    if (Date.now() - this.battery.at > 60_000) this.battery = { at: Date.now(), v: await readBattery() };
    const unavailable: Record<string, string> = {
      temperature: process.platform === 'darwin' ? 'macOS solo expone la temperatura con herramientas que requieren privilegios (powermetrics/sudo); HomeFlix no los solicita.' : 'No se encontró un sensor accesible sin privilegios.',
      power: 'El consumo eléctrico no está disponible sin privilegios de administrador.',
    };
    if (!this.battery.v) unavailable.battery = 'Este equipo no tiene batería o el sistema no la expone.';
    if (this.mem.r.availableBytes === null) unavailable.availableMemory = 'No se pudo leer la memoria disponible; se usa la memoria libre del sistema.';
    if (this.mem.r.swapTotalBytes === null) unavailable.swap = 'No se pudo leer el uso de swap en esta plataforma.';
    if (this.prevNet === null && this.ring.length > 0) unavailable.network = 'No se pudieron leer los contadores de las interfaces de red.';
    return {
      hostname: os.hostname(), platform: process.platform, osRelease: os.release(), arch: process.arch,
      cpuModel: cpus[0]?.model ?? 'desconocido', cpuCores: cpus.length, nodeVersion: process.version, version: this.opts.version,
      startedAt, uptimeSeconds: Math.round((this.deps.now() - startedAt) / 1000), osUptimeSeconds: Math.round(os.uptime()), pid: process.pid,
      interfaces: lanInterfaces(), battery: this.battery.v, unavailable,
    };
  }

  /** Para el motor de "disponibilidad": ¿el colector está vivo? */
  isFresh(now = this.deps.now()): boolean {
    return this.lastSampleAt > 0 && now - this.lastSampleAt < this.opts.intervalMs * 3 + 2000;
  }
}

