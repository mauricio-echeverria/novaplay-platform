import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';

/** Ejecuta un comando del sistema SIN shell, con timeout; nunca sudo. */
export function exec(cmd: string, args: string[], timeoutMs = 3000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

export interface CpuTimes {
  idle: number;
  total: number;
}

export const cpuTimes = (cpus = os.cpus()): CpuTimes[] =>
  cpus.map((c) => {
    const t = c.times;
    return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq };
  });

/** % de uso entre dos muestras reales de os.cpus() (nunca desde el load average). */
export function cpuPercent(prev: CpuTimes, cur: CpuTimes): number | null {
  const total = cur.total - prev.total;
  if (total <= 0) return null;
  const idle = Math.min(total, Math.max(0, cur.idle - prev.idle));
  return Math.round(((total - idle) / total) * 1000) / 10;
}

export function aggregateCpu(prev: CpuTimes[], cur: CpuTimes[]): { total: number | null; perCore: number[] | null } {
  if (prev.length === 0 || prev.length !== cur.length) return { total: null, perCore: null };
  const perCore = cur.map((c, i) => cpuPercent(prev[i]!, c));
  if (perCore.some((p) => p === null)) return { total: null, perCore: null };
  const total = cpuPercent(
    { idle: prev.reduce((a, c) => a + c.idle, 0), total: prev.reduce((a, c) => a + c.total, 0) },
    { idle: cur.reduce((a, c) => a + c.idle, 0), total: cur.reduce((a, c) => a + c.total, 0) },
  );
  return { total, perCore: perCore as number[] };
}

export interface MemReading {
  availableBytes: number | null;
  swapTotalBytes: number | null;
  swapUsedBytes: number | null;
}

/** macOS: memoria "disponible" = libre + inactiva + especulativa (lo que el sistema puede reutilizar sin paginar). */
export function parseVmStat(text: string): number | null {
  const size = /page size of (\d+) bytes/.exec(text);
  if (!size) return null;
  const pages = (label: string) => {
    const m = new RegExp(`^${label}:\\s+(\\d+)`, 'm').exec(text);
    return m ? Number(m[1]) : 0;
  };
  const n = pages('Pages free') + pages('Pages inactive') + pages('Pages speculative');
  return n > 0 ? n * Number(size[1]) : null;
}

function parseSwapUsage(text: string): { total: number; used: number } | null {
  const m = /total = ([\d.]+)([MGK])\s+used = ([\d.]+)([MGK])/.exec(text);
  if (!m) return null;
  const mult = (u: string) => (u === 'G' ? 1024 ** 3 : u === 'M' ? 1024 ** 2 : 1024);
  return { total: Number(m[1]) * mult(m[2]!), used: Number(m[3]) * mult(m[4]!) };
}

export function parseMeminfo(text: string): MemReading {
  const kb = (k: string) => {
    const m = new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(text);
    return m ? Number(m[1]) * 1024 : null;
  };
  const st = kb('SwapTotal');
  const sf = kb('SwapFree');
  return { availableBytes: kb('MemAvailable'), swapTotalBytes: st, swapUsedBytes: st !== null && sf !== null ? st - sf : null };
}

export async function readMemory(): Promise<MemReading> {
  try {
    if (process.platform === 'darwin') {
      const [vm, swap] = await Promise.all([exec('vm_stat', []).catch(() => ''), exec('sysctl', ['-n', 'vm.swapusage']).catch(() => '')]);
      const s = parseSwapUsage(swap);
      return { availableBytes: parseVmStat(vm), swapTotalBytes: s?.total ?? null, swapUsedBytes: s?.used ?? null };
    }
    if (process.platform === 'linux') return parseMeminfo(await fs.readFile('/proc/meminfo', 'utf8'));
  } catch {
    /* sin datos */
  }
  return { availableBytes: null, swapTotalBytes: null, swapUsedBytes: null };
}

export interface NetCounters {
  inBytes: number;
  outBytes: number;
}

/** macOS `netstat -ib`: las filas <Link#n> traen Ibytes/Obytes en las columnas 7.ª y 10.ª empezando por el final. */
export function parseNetstat(text: string, wanted: Set<string>): NetCounters | null {
  let inB = 0;
  let outB = 0;
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 8 || !cols[2]?.startsWith('<Link#')) continue;
    const name = cols[0]!.replace(/\*$/, '');
    if (!wanted.has(name) || seen.has(name)) continue;
    const tail = cols.slice(-7); // Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
    const i = Number(tail[2]);
    const o = Number(tail[5]);
    if (!Number.isFinite(i) || !Number.isFinite(o)) continue;
    seen.add(name);
    inB += i;
    outB += o;
  }
  return seen.size ? { inBytes: inB, outBytes: outB } : null;
}

export function parseProcNetDev(text: string, wanted: Set<string>): NetCounters | null {
  let inB = 0;
  let outB = 0;
  let found = false;
  for (const line of text.split('\n')) {
    const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!m || !wanted.has(m[1]!)) continue;
    const f = m[2]!.trim().split(/\s+/).map(Number);
    if (f.length >= 9 && Number.isFinite(f[0]) && Number.isFinite(f[8])) {
      inB += f[0]!;
      outB += f[8]!;
      found = true;
    }
  }
  return found ? { inBytes: inB, outBytes: outB } : null;
}

/** Interfaces de la LAN: no internas y con IPv4 privada (excluye túneles y VPN sin dirección privada). */
export function lanInterfaces(): Array<{ name: string; address: string; mac: string }> {
  const out: Array<{ name: string; address: string; mac: string }> = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)) out.push({ name, address: i.address, mac: i.mac });
  }
  return out;
}

export async function readNetwork(): Promise<NetCounters | null> {
  const wanted = new Set(lanInterfaces().map((i) => i.name));
  if (wanted.size === 0) return null;
  try {
    if (process.platform === 'darwin') return parseNetstat(await exec('netstat', ['-ib']), wanted);
    if (process.platform === 'linux') return parseProcNetDev(await fs.readFile('/proc/net/dev', 'utf8'), wanted);
  } catch {
    /* sin datos */
  }
  return null;
}

function parseBattery(text: string): { percent: number; source: string; charging: boolean } | null {
  const pct = /(\d+)%;\s*([a-z ]+)/i.exec(text);
  if (!pct) return null;
  const source = /Now drawing from '([^']+)'/.exec(text)?.[1] ?? 'desconocida';
  return { percent: Number(pct[1]), source, charging: /^charging/i.test(pct[2]!.trim()) };
}

export async function readBattery(): Promise<{ percent: number; source: string; charging: boolean } | null> {
  try {
    if (process.platform === 'darwin') return parseBattery(await exec('pmset', ['-g', 'batt']));
  } catch {
    /* sin batería */
  }
  return null;
}
