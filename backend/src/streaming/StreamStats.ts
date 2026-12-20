import type { Request, Response } from 'express';
import type { StreamOutcome } from './streamFile.js';

export interface StreamTotals {
  requests: number;
  status200: number;
  status206: number;
  status416: number;
  status4xx: number;
  status5xx: number;
  /** Cancelaciones normales: el cliente cerró la conexión (seek, cierre del reproductor, corte de red). Alias histórico: `aborted`. */
  aborted: number;
  /** Errores reales del servidor al servir (lectura de disco, fallos inesperados). */
  errors: number;
  bytesSent: number;
  active: number;
  latencyAvgMs: number | null;
  latencyP95Ms: number | null;
  ttfbAvgMs: number | null;
  ttfbP95Ms: number | null;
}

export type BytesSink = (playbackId: string, bytes: number) => void;
export type OutcomeSink = (playbackId: string, outcome: 'cancelled' | 'error') => void;

const RING = 300;
const p95 = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]!;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export const PLAYBACK_ID_PATTERN = /^[A-Za-z0-9_-]{8,40}$/;

export interface TrackedRequest {
  onHeaders: () => void;
  onBytes: (n: number) => void;
  /** Cierra el seguimiento exactamente una vez (idempotente). Debe llamarse siempre, también si hubo excepción. */
  end: (outcome: StreamOutcome | { kind: 'thrown'; status: number }) => void;
}

/**
 * Contadores del endpoint /api/stream. Todo es O(1) por fragmento y síncrono en memoria: nunca bloquea el envío
 * de vídeo ni escribe en disco. `active` se decrementa en `end()` (no depende del evento 'close' de la respuesta, que
 * ya pudo haberse emitido si el cliente se fue durante un await previo): no puede quedar desbalanceado.
 */
export class StreamStats {
  private t = { requests: 0, s200: 0, s206: 0, s416: 0, s4: 0, s5: 0, cancelled: 0, errors: 0, bytes: 0, active: 0 };
  private latency: number[] = [];
  private ttfb: number[] = [];

  constructor(
    private readonly sink: BytesSink = () => undefined,
    private readonly outcomeSink: OutcomeSink = () => undefined,
  ) {}

  /** Inicia el seguimiento de una petición; los callbacks se pasan a streamFile. */
  begin(req: Request, res: Response, playbackId?: string): TrackedRequest {
    const t0 = performance.now();
    this.t.requests++;
    this.t.active++;
    let firstData = false;
    let ended = false;
    return {
      onHeaders: () => {
        this.push(this.latency, performance.now() - t0);
      },
      onBytes: (n: number) => {
        this.t.bytes += n;
        if (!firstData) {
          firstData = true;
          this.push(this.ttfb, performance.now() - t0);
        }
        if (playbackId) this.sink(playbackId, n);
      },
      end: (outcome) => {
        if (ended) return;
        ended = true;
        this.t.active--;
        const code = outcome.kind === 'thrown' ? outcome.status : outcome.kind === 'rejected' ? 416 : res.statusCode;
        if (code === 200) this.t.s200++;
        else if (code === 206) this.t.s206++;
        else if (code === 416) this.t.s416++;
        else if (code >= 500) this.t.s5++;
        else if (code >= 400) this.t.s4++;
        if (outcome.kind === 'client-closed' && req.method !== 'HEAD') {
          this.t.cancelled++;
          if (playbackId) this.outcomeSink(playbackId, 'cancelled');
        } else if (outcome.kind === 'error' || (outcome.kind === 'thrown' && outcome.status >= 500)) {
          this.t.errors++;
          if (playbackId) this.outcomeSink(playbackId, 'error');
        }
      },
    };
  }

  private push(ring: number[], v: number): void {
    ring.push(v);
    if (ring.length > RING) ring.shift();
  }

  get bytesSent(): number {
    return this.t.bytes;
  }
  get activeTransfers(): number {
    return this.t.active;
  }

  totals(): StreamTotals {
    const t = this.t;
    return {
      requests: t.requests,
      status200: t.s200,
      status206: t.s206,
      status416: t.s416,
      status4xx: t.s4,
      status5xx: t.s5,
      aborted: t.cancelled,
      errors: t.errors,
      bytesSent: t.bytes,
      active: t.active,
      latencyAvgMs: avg(this.latency),
      latencyP95Ms: p95(this.latency),
      ttfbAvgMs: avg(this.ttfb),
      ttfbP95Ms: p95(this.ttfb),
    };
  }
}
