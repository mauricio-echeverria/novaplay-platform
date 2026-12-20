import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface LogEntry {
  ts: number;
  level: LogLevel;
  component: string;
  message: string;
  ctx?: Record<string, unknown>;
}

export interface LoggerOptions {
  /** Carpeta de registros; undefined = solo memoria/consola. */
  dir?: string;
  level?: LogLevel;
  maxBytes?: number;
  maxFiles?: number;
  retentionDays?: number;
  /** Rutas a ocultar (p. ej. raíz del proyecto → <proyecto>). */
  pathAliases?: Array<[string, string]>;
  console?: boolean;
  ringSize?: number;
}

const SECRET_KEY = /pass|token|secret|cookie|authorization|csrf|hash|salt/i;

export interface LogQuery {
  level?: LogLevel;
  component?: string;
  q?: string;
  since?: number;
  limit?: number;
}

/**
 * Registro estructurado JSON-lines con rotación por tamaño y retención por días. Un anillo en memoria sirve al visor
 * sin releer disco. Redacta secretos y rutas absolutas. Escribe en lotes (nunca bloquea el bucle de eventos).
 */
export class Logger {
  private readonly ring: LogEntry[] = [];
  private queue: string[] = [];
  private flushing: Promise<void> = Promise.resolve();
  private size = 0;
  private readonly file: string | null;
  private readonly aliases: Array<[string, string]>;
  private level: LogLevel;

  constructor(private readonly opts: LoggerOptions = {}) {
    this.level = opts.level ?? 'info';
    this.file = opts.dir ? path.join(opts.dir, 'homeflix.log') : null;
    this.aliases = [...(opts.pathAliases ?? []), [os.homedir(), '~']].filter(([from]) => from && from !== '/').sort((a, b) => b[0]!.length - a[0]!.length) as Array<[string, string]>;
    if (this.file) {
      fs.mkdirSync(opts.dir!, { recursive: true });
      try {
        this.size = fs.statSync(this.file).size;
      } catch {
        this.size = 0;
      }
      this.loadTail();
    }
  }

  setLevel(level: LogLevel): void {
    this.level = level;
  }
  getLevel(): LogLevel {
    return this.level;
  }

  private loadTail(): void {
    try {
      const raw = fs.readFileSync(this.file!, 'utf8').split('\n').slice(-600);
      for (const line of raw) {
        if (!line) continue;
        try {
          const e = JSON.parse(line) as LogEntry;
          if (typeof e.ts === 'number' && e.level in ORDER) this.ring.push(e);
        } catch {
          /* línea parcial */
        }
      }
    } catch {
      /* sin registro previo */
    }
  }

  private scrub(text: string): string {
    let out = text;
    for (const [from, to] of this.aliases) out = out.split(from).join(to);
    return out;
  }

  private cleanCtx(ctx: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(ctx)) {
      if (SECRET_KEY.test(k)) out[k] = '[oculto]';
      else if (typeof v === 'string') out[k] = this.scrub(v).slice(0, 500);
      else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v;
      else if (v instanceof Error) out[k] = this.scrub(v.message).slice(0, 500);
      else if (v !== undefined) out[k] = this.scrub(JSON.stringify(v) ?? '').slice(0, 500);
    }
    return out;
  }

  log(level: LogLevel, component: string, message: string, ctx?: Record<string, unknown>): void {
    if (ORDER[level] < ORDER[this.level]) return;
    const entry: LogEntry = { ts: Date.now(), level, component, message: this.scrub(message).slice(0, 1000) };
    if (ctx && Object.keys(ctx).length) entry.ctx = this.cleanCtx(ctx);
    this.ring.push(entry);
    const max = this.opts.ringSize ?? 3000;
    if (this.ring.length > max) this.ring.splice(0, this.ring.length - max);
    if (this.opts.console !== false && ORDER[level] >= ORDER.info) {
      const line = `[novaplay] ${entry.message}`;
      (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
    }
    if (this.file) {
      this.queue.push(JSON.stringify(entry) + '\n');
      if (this.queue.length === 1) setTimeout(() => this.flush(), 500).unref();
    }
  }

  debug = (component: string, message: string, ctx?: Record<string, unknown>) => this.log('debug', component, message, ctx);
  info = (component: string, message: string, ctx?: Record<string, unknown>) => this.log('info', component, message, ctx);
  warn = (component: string, message: string, ctx?: Record<string, unknown>) => this.log('warn', component, message, ctx);
  error = (component: string, message: string, ctx?: Record<string, unknown>) => this.log('error', component, message, ctx);

  /** Adaptador para el código existente que recibe `log(msg: string)`: el nivel se infiere del texto. */
  legacy(component: string): (msg: string) => void {
    return (msg) => {
      const lvl: LogLevel = /^⚠|fallid|no se pudo|error|excedi/i.test(msg) ? 'warn' : 'info';
      this.log(lvl, component, msg);
    };
  }

  flush(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      if (!this.file || this.queue.length === 0) return;
      const chunk = this.queue.join('');
      this.queue = [];
      try {
        if (this.size + chunk.length > (this.opts.maxBytes ?? 5 * 1024 * 1024)) await this.rotate();
        await fsp.appendFile(this.file, chunk);
        this.size += Buffer.byteLength(chunk);
      } catch {
        /* el registro nunca debe tumbar el servidor */
      }
    });
    return this.flushing;
  }

  private async rotate(): Promise<void> {
    const keep = this.opts.maxFiles ?? 5;
    const base = this.file!;
    await fsp.rm(`${base}.${keep - 1}`, { force: true });
    for (let i = keep - 2; i >= 1; i--) await fsp.rename(`${base}.${i}`, `${base}.${i + 1}`).catch(() => undefined);
    await fsp.rename(base, `${base}.1`).catch(() => undefined);
    this.size = 0;
  }

  /** Elimina registros rotados más antiguos que la retención. */
  async prune(now = Date.now()): Promise<number> {
    if (!this.opts.dir) return 0;
    const limit = now - (this.opts.retentionDays ?? 14) * 86_400_000;
    let removed = 0;
    for (const name of await fsp.readdir(this.opts.dir).catch(() => [] as string[])) {
      if (!/^homeflix\.log\.\d+$/.test(name)) continue;
      const f = path.join(this.opts.dir, name);
      const st = await fsp.stat(f).catch(() => null);
      if (st && st.mtimeMs < limit) {
        await fsp.rm(f, { force: true });
        removed++;
      }
    }
    return removed;
  }

  query(q: LogQuery = {}): LogEntry[] {
    const needle = q.q?.toLowerCase();
    const min = q.level ? ORDER[q.level] : 0;
    const out: LogEntry[] = [];
    for (let i = this.ring.length - 1; i >= 0 && out.length < (q.limit ?? 300); i--) {
      const e = this.ring[i]!;
      if (ORDER[e.level] < min) continue;
      if (q.component && e.component !== q.component) continue;
      if (q.since && e.ts < q.since) continue;
      if (needle && !`${e.message} ${e.component} ${e.ctx ? JSON.stringify(e.ctx) : ''}`.toLowerCase().includes(needle)) continue;
      out.push(e);
    }
    return out;
  }

  components(): string[] {
    return [...new Set(this.ring.map((e) => e.component))].sort();
  }

  recentErrors(sinceMs: number): number {
    const since = Date.now() - sinceMs;
    let n = 0;
    for (let i = this.ring.length - 1; i >= 0 && this.ring[i]!.ts >= since; i--) if (this.ring[i]!.level === 'error') n++;
    return n;
  }

  fileInfo(): { files: number; bytes: number } {
    if (!this.opts.dir) return { files: 0, bytes: 0 };
    let files = 0;
    let bytes = 0;
    try {
      for (const n of fs.readdirSync(this.opts.dir)) {
        if (!n.startsWith('homeflix.log')) continue;
        files++;
        bytes += fs.statSync(path.join(this.opts.dir, n)).size;
      }
    } catch {
      /* sin carpeta */
    }
    return { files, bytes };
  }
}
