/** Limitador de ventana fija por clave (IP del socket). Memoria acotada: las ventanas vencidas se purgan. */
export class RateLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** true si la petición entra en el cupo. */
  allow(key: string): boolean {
    const t = this.now();
    let h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      if (this.hits.size > 2000) this.purge(t);
      h = { start: t, count: 0 };
      this.hits.set(key, h);
    }
    h.count++;
    return h.count <= this.limit;
  }

  private purge(t: number): void {
    for (const [k, h] of this.hits) if (t - h.start >= this.windowMs) this.hits.delete(k);
  }
}
