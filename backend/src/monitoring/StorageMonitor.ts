import fs from 'node:fs/promises';
import path from 'node:path';
import type { StorageInfo } from '../contracts/admin.js';

export interface StorageSources {
  mediaRoot: string;
  generatedArtworkDir: string;
  thumbnailsDir: string;
  mediaInfoDir: string;
  playbackCacheDir: string;
  dataDir: string;
  backupsDir: string;
  logsDir: string;
  dbSize: () => number;
  /** Inventario ya calculado por el escáner (no se recorren los vídeos). */
  inventory: () => Array<{ kind?: 'movie'; seriesId: string; name: string; bytes: number; episodes: number; seasons: Array<{ season: number; bytes: number; episodes: number }> }>;
  emptyFiles: () => number;
  duplicateBytes: () => number | null;
}

interface DirSize {
  total: number;
  byName: Map<string, number>;
}

/** Suma tamaños recorriendo un árbol pequeño (data/). Cede el bucle periódicamente. */
async function walk(dir: string, onFile?: (name: string, size: number) => void): Promise<number> {
  let total = 0;
  let n = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try {
          const size = (await fs.stat(p)).size;
          total += size;
          onFile?.(e.name, size);
        } catch {
          /* desapareció */
        }
        if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
      }
    }
  }
  return total;
}

/**
 * Almacenamiento: el volumen se consulta con statfs (barato, cada ~30 s); los tamaños de data/ se calculan como mucho
 * cada 5 min en segundo plano; la biblioteca usa el inventario del escáner (nunca recorre los vídeos).
 */
export class StorageMonitor {
  private cached: StorageInfo | null = null;
  private volumeAt = 0;
  private dirsAt = 0;
  private inflight: Promise<void> | null = null;
  private dirs: Pick<StorageInfo, 'dataBytes' | 'postersBytes' | 'backdropsBytes' | 'thumbnailsBytes' | 'cacheBytes' | 'playbackCacheBytes' | 'backupsBytes' | 'logsBytes'> = {
    dataBytes: 0, postersBytes: 0, backdropsBytes: 0, thumbnailsBytes: 0, cacheBytes: 0, playbackCacheBytes: 0, backupsBytes: 0, logsBytes: 0,
  };

  constructor(
    private readonly src: StorageSources,
    private readonly volumeTtlMs = 30_000,
    private readonly dirsTtlMs = 300_000,
  ) {}

  get(): StorageInfo | null {
    return this.cached;
  }

  /** Recalcula lo caducado y devuelve el estado (compartido por todos los clientes). */
  refresh(force = false, now = Date.now()): Promise<StorageInfo> {
    if (this.inflight && !force) return this.inflight.then(() => this.cached!);
    this.inflight = this.compute(force, now).finally(() => {
      this.inflight = null;
    });
    return this.inflight.then(() => this.cached!);
  }

  private async compute(force: boolean, now: number): Promise<void> {
    let volume = this.cached?.mediaVolume ?? null;
    if (force || now - this.volumeAt > this.volumeTtlMs || !this.cached) {
      try {
        const st = await fs.statfs(this.src.mediaRoot);
        const total = st.blocks * st.bsize;
        const free = st.bavail * st.bsize;
        volume = { totalBytes: total, freeBytes: free, usedBytes: Math.max(0, total - free) };
      } catch {
        volume = null;
      }
      this.volumeAt = now;
    }
    if (force || now - this.dirsAt > this.dirsTtlMs || !this.cached) {
      let posters = 0;
      let backdrops = 0;
      await walk(this.src.generatedArtworkDir, (name, size) => {
        if (/^(admin-)?poster|^season-/.test(name)) posters += size;
        else if (/backdrop/.test(name)) backdrops += size;
      });
      const [thumbs, cache, pcache, backups, logs, data] = await Promise.all([walk(this.src.thumbnailsDir), walk(this.src.mediaInfoDir), walk(this.src.playbackCacheDir), walk(this.src.backupsDir), walk(this.src.logsDir), walk(this.src.dataDir)]);
      this.dirs = { dataBytes: data, postersBytes: posters, backdropsBytes: backdrops, thumbnailsBytes: thumbs, cacheBytes: cache, playbackCacheBytes: pcache, backupsBytes: backups, logsBytes: logs };
      this.dirsAt = Date.now();
    }
    const inv = this.src.inventory();
    this.cached = {
      updatedAt: Date.now(),
      mediaVolume: volume,
      libraryBytes: inv.reduce((a, s) => a + s.bytes, 0),
      seriesBytes: inv.filter((s) => s.kind !== 'movie').reduce((a, s) => a + s.bytes, 0),
      moviesBytes: inv.filter((s) => s.kind === 'movie').reduce((a, s) => a + s.bytes, 0),
      databaseBytes: this.src.dbSize(),
      emptyFiles: this.src.emptyFiles(),
      duplicateReclaimableBytes: this.src.duplicateBytes(),
      ...this.dirs,
      perSeries: [...inv].sort((a, b) => b.bytes - a.bytes),
    };
  }
}

