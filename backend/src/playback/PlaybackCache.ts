import fs from 'node:fs/promises';
import path from 'node:path';
import type { PlaybackMode } from '../contracts/playback.js';

export const KEY_PATTERN = /^[a-f0-9]{16}$/;

export interface VariantMeta {
  key: string;
  episodeId: string;
  /** Firma del original (tamaño:fecha). Si cambia, la variante deja de ser válida. */
  sig: string;
  mode: PlaybackMode;
  bytes: number;
  encoder: string | null;
  createdAt: number;
  lastUsed: number;
  buildMs: number;
  speed: number | null;
}

const PROTECT_RECENT_MS = 10 * 60_000;

/**
 * Caché local de variantes compatibles (data/playback-cache/<episodio>/<clave>.mp4).
 * - Escritura atómica: FFmpeg escribe `<clave>.mp4.part`; solo `rename` lo convierte en variante lista (nunca se sirve un MP4 a medias).
 * - Invalidación por firma del original; limpieza de `.part` huérfanos al arrancar.
 * - Límite de tamaño con expulsión LRU que respeta lo que se está reproduciendo o se usó hace poco.
 */
export class PlaybackCache {
  private readonly inUse = new Map<string, number>();
  private readonly lastUsed = new Map<string, number>();
  private readonly checked = new Set<string>();

  constructor(readonly dir: string, private maxBytes: number, private readonly now: () => number = Date.now) {}

  episodeDir(episodeId: string): string {
    return path.join(this.dir, episodeId);
  }
  file(episodeId: string, key: string): string {
    return path.join(this.episodeDir(episodeId), `${key}.mp4`);
  }
  partFile(episodeId: string, key: string): string {
    return `${this.file(episodeId, key)}.part`;
  }
  private metaFile(episodeId: string, key: string): string {
    return path.join(this.episodeDir(episodeId), `${key}.json`);
  }

  setLimit(bytes: number): void {
    this.maxBytes = bytes;
  }

  /** Arranque: crea la carpeta y borra archivos incompletos de ejecuciones anteriores. Devuelve cuántos eliminó. */
  async init(): Promise<number> {
    await fs.mkdir(this.dir, { recursive: true });
    let removed = 0;
    for (const ep of await this.safeReaddir(this.dir)) {
      const d = path.join(this.dir, ep);
      for (const f of await this.safeReaddir(d)) {
        if (f.endsWith('.part') || f.endsWith('.tmp')) {
          await fs.rm(path.join(d, f), { force: true });
          removed++;
        }
      }
    }
    return removed;
  }

  private async safeReaddir(d: string): Promise<string[]> {
    try {
      return await fs.readdir(d);
    } catch {
      return [];
    }
  }

  /** Variante lista y coherente (MP4 + metadatos + tamaño) o null. */
  async get(episodeId: string, key: string): Promise<VariantMeta | null> {
    try {
      const meta = JSON.parse(await fs.readFile(this.metaFile(episodeId, key), 'utf8')) as VariantMeta;
      const st = await fs.stat(this.file(episodeId, key));
      if (st.size !== meta.bytes || meta.key !== key) return null;
      meta.lastUsed = this.lastUsed.get(key) ?? meta.lastUsed;
      return meta;
    } catch {
      return null;
    }
  }

  touch(key: string): void {
    this.lastUsed.set(key, this.now());
  }

  async commit(meta: VariantMeta): Promise<void> {
    const mp4 = this.file(meta.episodeId, meta.key);
    await fs.rename(this.partFile(meta.episodeId, meta.key), mp4);
    const tmp = `${this.metaFile(meta.episodeId, meta.key)}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(meta));
    await fs.rename(tmp, this.metaFile(meta.episodeId, meta.key));
    this.touch(meta.key);
  }

  acquire(key: string): void {
    this.inUse.set(key, (this.inUse.get(key) ?? 0) + 1);
    this.touch(key);
  }
  release(key: string): void {
    const n = (this.inUse.get(key) ?? 1) - 1;
    if (n <= 0) this.inUse.delete(key);
    else this.inUse.set(key, n);
    this.touch(key);
  }
  isProtected(key: string): boolean {
    return this.inUse.has(key) || this.now() - (this.lastUsed.get(key) ?? 0) < PROTECT_RECENT_MS;
  }

  private async list(): Promise<VariantMeta[]> {
    const all: VariantMeta[] = [];
    for (const ep of await this.safeReaddir(this.dir)) {
      for (const f of await this.safeReaddir(path.join(this.dir, ep))) {
        if (!f.endsWith('.json')) continue;
        try {
          all.push(JSON.parse(await fs.readFile(path.join(this.dir, ep, f), 'utf8')) as VariantMeta);
        } catch {
          /* metadatos ilegibles: se ignoran */
        }
      }
    }
    return all;
  }

  private async remove(m: Pick<VariantMeta, 'episodeId' | 'key'>): Promise<void> {
    await fs.rm(this.file(m.episodeId, m.key), { force: true });
    await fs.rm(this.metaFile(m.episodeId, m.key), { force: true });
  }

  /** Borra variantes de este episodio hechas con otra versión del original (una vez por firma y proceso). */
  async invalidate(episodeId: string, sig: string): Promise<number> {
    const tag = `${episodeId}:${sig}`;
    if (this.checked.has(tag)) return 0;
    this.checked.add(tag);
    let n = 0;
    for (const f of await this.safeReaddir(this.episodeDir(episodeId))) {
      if (!f.endsWith('.json')) continue;
      try {
        const m = JSON.parse(await fs.readFile(path.join(this.episodeDir(episodeId), f), 'utf8')) as VariantMeta;
        if (m.sig !== sig && !this.inUse.has(m.key)) {
          await this.remove(m);
          n++;
        }
      } catch {
        /* ignorar */
      }
    }
    return n;
  }

  async totalBytes(): Promise<number> {
    return (await this.list()).reduce((a, m) => a + m.bytes, 0);
  }

  /** Borra todas las variantes regenerables salvo las protegidas (en reproducción o usadas hace pocos minutos). */
  async clearUnprotected(): Promise<{ removed: number; bytes: number; kept: number }> {
    let removed = 0, bytes = 0, kept = 0;
    for (const m of await this.list()) {
      if (this.isProtected(m.key)) { kept++; continue; }
      await this.remove(m);
      removed++;
      bytes += m.bytes;
    }
    return { removed, bytes, kept };
  }

  /** Expulsa las variantes menos recientes hasta cumplir el límite. Nunca toca las protegidas ni `keep`. */
  async enforceLimit(keep: Set<string> = new Set()): Promise<number> {
    const all = await this.list();
    let total = all.reduce((a, m) => a + m.bytes, 0);
    if (total <= this.maxBytes) return 0;
    const candidates = all.filter((m) => !keep.has(m.key) && !this.isProtected(m.key)).sort((a, b) => (this.lastUsed.get(a.key) ?? a.lastUsed) - (this.lastUsed.get(b.key) ?? b.lastUsed));
    let removed = 0;
    for (const m of candidates) {
      if (total <= this.maxBytes) break;
      await this.remove(m);
      total -= m.bytes;
      removed++;
    }
    return removed;
  }
}
