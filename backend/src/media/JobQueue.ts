import type { JobDto, JobState, JobType } from '../contracts/admin.js';

export interface JobMeta {
  type: JobType;
  seriesId?: string;
  label?: string;
}

export interface JobContext {
  /** Progreso real y medible (p. ej. fotogramas procesados / total). */
  setProgress(done: number, total: number): void;
}

interface Record_ extends JobMeta {
  id: string;
  key: string;
  priority: number;
  state: JobState;
  attempts: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  progress: { done: number; total: number } | null;
  fn: ((ctx: JobContext) => Promise<void>) | null;
  manual: boolean;
}

export interface JobQueueOptions {
  /** Concurrencia base; puede ser dinámica. */
  concurrency: number | (() => number);
  onError?: (key: string, err: Error) => void;
  onDrain?: () => void;
  /**
   * ¿Puede arrancar ahora este trabajo? Se usa para dar prioridad a la reproducción: mientras haya streaming activo,
   * los trabajos pesados (miniaturas, carátulas) esperan; las sondas FFprobe (prioridad 0) y los lanzados por el admin no.
   */
  gate?: (priority: number) => boolean;
  /** Eventos de ciclo de vida (para el registro estructurado). */
  onState?: (job: JobDto) => void;
  historyLimit?: number;
  now?: () => number;
  nameOf?: (seriesId: string) => string | null;
}

const MAX_ATTEMPTS = 5;

/**
 * Cola de trabajos en memoria con concurrencia limitada y prioridad (menor número = antes; negativo = interactivo).
 * Una clave igual a la de un trabajo pendiente/en curso se ignora. Cada trabajo deja un registro (estado, espera,
 * duración, intentos, error) y los fallidos pueden reintentarse de forma controlada. Un error nunca detiene la cola.
 */
export class JobQueue {
  private waiting: Record_[] = [];
  private readonly records = new Map<string, Record_>();
  private readonly keys = new Set<string>();
  private running = 0;
  private seq = 0;
  private idleWaiters: Array<() => void> = [];
  private retryTimer: NodeJS.Timeout | null = null;
  private deferred = false;
  private readonly totals: Record<string, { completed: number; failed: number }> = {};
  private readonly now: () => number;

  constructor(private readonly o: JobQueueOptions) {
    this.now = o.now ?? Date.now;
  }

  get pending(): number {
    return this.waiting.length + this.running;
  }
  get runningCount(): number {
    return this.running;
  }
  get concurrency(): number {
    return typeof this.o.concurrency === 'function' ? this.o.concurrency() : this.o.concurrency;
  }
  get deferredForPlayback(): boolean {
    return this.deferred;
  }

  add(key: string, priority: number, fn: (ctx: JobContext) => Promise<void>, meta: JobMeta = { type: 'probe' }, manual = false): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    const rec: Record_ = {
      ...meta, id: `j${++this.seq}`, key, priority, state: 'pending', attempts: 0, createdAt: this.now(), startedAt: null, finishedAt: null,
      error: null, progress: null, fn, manual,
    };
    this.records.set(rec.id, rec);
    this.enqueue(rec);
    this.trim();
    return true;
  }

  private enqueue(rec: Record_): void {
    this.waiting.push(rec);
    this.waiting.sort((a, b) => a.priority - b.priority || Number(a.id.slice(1)) - Number(b.id.slice(1)));
    this.pump();
  }

  private notify(rec: Record_): void {
    this.o.onState?.(this.toDto(rec));
  }

  private pump(): void {
    this.deferred = false;
    while (this.running < this.concurrency && this.waiting.length > 0) {
      const idx = this.waiting.findIndex((j) => !this.o.gate || this.o.gate(j.priority));
      if (idx < 0) {
        this.deferred = true;
        this.scheduleRetry();
        return;
      }
      const job = this.waiting.splice(idx, 1)[0]!;
      this.running++;
      job.state = 'running';
      job.attempts++;
      job.startedAt = this.now();
      job.error = null;
      this.notify(job);
      // setImmediate: add() nunca ejecuta el trabajo de forma síncrona (el llamador no se bloquea).
      setImmediate(() => {
        const ctx: JobContext = { setProgress: (done, total) => (job.progress = { done, total }) };
        (job.fn ?? (async () => undefined))(ctx)
          .then(() => {
            job.state = 'completed';
            if (job.progress) job.progress.done = job.progress.total;
            (this.totals[job.type] ??= { completed: 0, failed: 0 }).completed++;
          })
          .catch((err: unknown) => {
            const e = err instanceof Error ? err : new Error(String(err));
            job.state = 'failed';
            job.error = e.message.slice(0, 300);
            (this.totals[job.type] ??= { completed: 0, failed: 0 }).failed++;
            this.o.onError?.(job.key, e);
          })
          .finally(() => {
            job.finishedAt = this.now();
            this.running--;
            this.keys.delete(job.key);
            this.notify(job);
            this.trim();
            if (this.pending === 0) {
              this.o.onDrain?.();
              for (const w of this.idleWaiters.splice(0)) w();
            } else this.pump();
          });
      });
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.pump();
    }, 3000);
    this.retryTimer.unref();
  }

  /** Ejecuta `fn` ahora (fuera de la cola) dejando constancia en el monitor: escaneos, limpiezas… */
  async track<T>(meta: JobMeta, fn: (ctx: JobContext) => Promise<T>): Promise<T> {
    const rec: Record_ = {
      ...meta, id: `j${++this.seq}`, key: `track:${this.seq}`, priority: -2, state: 'running', attempts: 1, createdAt: this.now(), startedAt: this.now(),
      finishedAt: null, error: null, progress: null, fn: null, manual: false,
    };
    this.records.set(rec.id, rec);
    this.notify(rec);
    try {
      const out = await fn({ setProgress: (done, total) => (rec.progress = { done, total }) });
      rec.state = 'completed';
      (this.totals[rec.type] ??= { completed: 0, failed: 0 }).completed++;
      return out;
    } catch (err) {
      rec.state = 'failed';
      rec.error = (err as Error).message.slice(0, 300);
      (this.totals[rec.type] ??= { completed: 0, failed: 0 }).failed++;
      throw err;
    } finally {
      rec.finishedAt = this.now();
      this.notify(rec);
      this.trim();
    }
  }

  retry(id: string): { ok: true } | { ok: false; reason: string } {
    const rec = this.records.get(id);
    if (!rec) return { ok: false, reason: 'Trabajo no encontrado.' };
    if (rec.state !== 'failed' || !rec.fn) return { ok: false, reason: 'Solo se pueden reintentar trabajos fallidos.' };
    if (rec.attempts >= MAX_ATTEMPTS) return { ok: false, reason: `Se alcanzó el máximo de ${MAX_ATTEMPTS} intentos.` };
    if (this.keys.has(rec.key)) return { ok: false, reason: 'Ya hay un trabajo equivalente en cola.' };
    this.keys.add(rec.key);
    rec.state = 'pending';
    rec.error = null;
    rec.finishedAt = null;
    rec.startedAt = null;
    rec.createdAt = this.now();
    rec.progress = null;
    rec.priority = Math.min(rec.priority, -1); // reintento pedido por una persona: no espera al streaming
    this.notify(rec);
    this.enqueue(rec);
    return { ok: true };
  }

  cancel(id: string): { ok: true } | { ok: false; reason: string } {
    const rec = this.records.get(id);
    if (!rec) return { ok: false, reason: 'Trabajo no encontrado.' };
    const i = this.waiting.indexOf(rec);
    if (rec.state !== 'pending' || i < 0) return { ok: false, reason: 'Solo se pueden cancelar trabajos pendientes (los que ya están en ejecución terminan solos).' };
    this.waiting.splice(i, 1);
    this.keys.delete(rec.key);
    rec.state = 'cancelled';
    rec.finishedAt = this.now();
    this.notify(rec);
    if (this.pending === 0) {
      this.o.onDrain?.();
      for (const w of this.idleWaiters.splice(0)) w();
    }
    return { ok: true };
  }

  private trim(): void {
    const limit = this.o.historyLimit ?? 400;
    const finished = [...this.records.values()].filter((r) => r.state === 'completed' || r.state === 'failed' || r.state === 'cancelled');
    let excess = finished.length - limit;
    if (excess <= 0) return;
    // Los fallidos se conservan más tiempo: primero se descartan los más antiguos que no fallaron.
    finished.sort((a, b) => Number(a.state === 'failed') - Number(b.state === 'failed') || (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    for (const r of finished) {
      if (excess-- <= 0) break;
      this.records.delete(r.id);
      r.fn = null;
    }
  }

  private toDto(r: Record_): JobDto {
    const now = this.now();
    return {
      id: r.id, type: r.type, state: r.state, seriesId: r.seriesId ?? null, seriesName: r.seriesId ? this.o.nameOf?.(r.seriesId) ?? null : null,
      label: r.label ?? r.type, attempts: r.attempts, createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt,
      waitMs: r.startedAt !== null ? r.startedAt - r.createdAt : r.state === 'pending' ? now - r.createdAt : null,
      runMs: r.startedAt !== null ? (r.finishedAt ?? now) - r.startedAt : null,
      progress: r.progress ? { ...r.progress } : null, error: r.error,
      retryable: r.state === 'failed' && !!r.fn && r.attempts < MAX_ATTEMPTS, cancellable: r.state === 'pending',
    };
  }

  list(limit = 200): JobDto[] {
    const order: Record<JobState, number> = { running: 0, pending: 1, failed: 2, completed: 3, cancelled: 4 };
    return [...this.records.values()]
      .sort((a, b) => order[a.state] - order[b.state] || (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))
      .slice(0, limit)
      .map((r) => this.toDto(r));
  }

  summary() {
    const c = { pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const r of this.records.values()) c[r.state]++;
    return { ...c, concurrency: this.concurrency, deferredForPlayback: this.deferred };
  }

  byType(): Record<string, { completed: number; failed: number }> {
    return this.totals;
  }

  /** Se resuelve cuando no queda nada pendiente ni en curso. */
  idle(): Promise<void> {
    return this.pending === 0 ? Promise.resolve() : new Promise((r) => this.idleWaiters.push(r));
  }
}
