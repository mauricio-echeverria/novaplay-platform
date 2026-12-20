import type { Response } from 'express';

/** Difusión SSE: una serialización por muestra, compartida por todos los clientes. Limpia al cerrar la conexión. */
export class LiveHub {
  private readonly clients = new Set<Response>();
  private pinger: NodeJS.Timeout | null = null;

  constructor(private readonly maxClients = 20) {}

  get size(): number {
    return this.clients.size;
  }

  /** false si se alcanzó el máximo de clientes. */
  add(res: Response, initial: unknown): boolean {
    if (this.clients.size >= this.maxClients) return false;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: snapshot\ndata: ${JSON.stringify(initial)}\n\n`);
    this.clients.add(res);
    const drop = () => {
      this.clients.delete(res);
      if (this.clients.size === 0 && this.pinger) {
        clearInterval(this.pinger);
        this.pinger = null;
      }
    };
    res.on('close', drop);
    res.on('error', drop);
    this.pinger ??= setInterval(() => {
      for (const c of this.clients) c.write(': ping\n\n');
    }, 15_000);
    this.pinger.unref();
    return true;
  }

  broadcast(build: () => unknown): void {
    if (this.clients.size === 0) return;
    const payload = `event: snapshot\ndata: ${JSON.stringify(build())}\n\n`;
    for (const c of this.clients) c.write(payload);
  }

  closeAll(): void {
    for (const c of this.clients) c.end();
    this.clients.clear();
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
  }
}
