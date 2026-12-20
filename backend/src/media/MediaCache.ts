import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ID_PATTERN } from '../library/ids.js';
import type { MediaInfo } from './probe.js';

export interface EpisodeCacheEntry {
  /** Firma del archivo de vídeo (tamaño:mtime). Si cambia, se descarta todo lo derivado. */
  sig: string;
  probe?: MediaInfo;
  probeVersion?: number;
  probeFailed?: boolean;
  thumbVersion?: number;
  thumbAt?: number;
  thumbFailed?: boolean;
}

interface SeriesFile {
  version: 1;
  episodes: Record<string, EpisodeCacheEntry>;
}

/**
 * Caché persistente por serie en data/media-info/<seriesId>.json: resultados de FFprobe y estado de miniaturas.
 * Evita reprocesar vídeos entre arranques. Escritura atómica y diferida.
 */
export class MediaCache {
  private readonly series = new Map<string, SeriesFile>();
  private readonly dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly dir: string) {}

  private load(seriesId: string): SeriesFile {
    let f = this.series.get(seriesId);
    if (!f) {
      f = { version: 1, episodes: {} };
      try {
        const raw = JSON.parse(fsSync.readFileSync(path.join(this.dir, `${seriesId}.json`), 'utf8')) as SeriesFile;
        if (raw?.version === 1 && raw.episodes && typeof raw.episodes === 'object') f = raw;
      } catch {
        /* sin caché previa o corrupta: se reconstruye */
      }
      this.series.set(seriesId, f);
    }
    return f;
  }

  /** Lectura sin efectos: undefined si no hay entrada vigente para esa firma. */
  peek(seriesId: string, episodeId: string, sig: string): EpisodeCacheEntry | undefined {
    const e = this.load(seriesId).episodes[episodeId];
    return e && e.sig === sig ? e : undefined;
  }

  /** Entrada vigente; si el archivo cambió se reinicia (se descartan sonda y miniatura). */
  entry(seriesId: string, episodeId: string, sig: string): EpisodeCacheEntry {
    const f = this.load(seriesId);
    let e = f.episodes[episodeId];
    if (!e || e.sig !== sig) {
      e = { sig };
      f.episodes[episodeId] = e;
      this.touch(seriesId);
    }
    return e;
  }

  touch(seriesId: string): void {
    this.dirty.add(seriesId);
    this.timer ??= setTimeout(() => void this.flush(), 400);
    this.timer.unref();
  }

  /** Conserva solo los episodios/series vigentes. */
  retain(current: Map<string, Set<string>>): void {
    for (const id of [...this.series.keys()]) if (!current.has(id)) this.series.delete(id);
    try {
      for (const name of fsSync.readdirSync(this.dir)) {
        const id = name.replace(/\.json$/, '');
        if (ID_PATTERN.test(id) && name.endsWith('.json') && !current.has(id)) fsSync.rmSync(path.join(this.dir, name), { force: true });
      }
    } catch {
      /* el directorio puede no existir aún */
    }
    for (const [seriesId, ids] of current) {
      const f = this.load(seriesId);
      for (const epId of Object.keys(f.episodes)) {
        if (!ids.has(epId)) {
          delete f.episodes[epId];
          this.touch(seriesId);
        }
      }
    }
  }

  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ids = [...this.dirty];
    this.dirty.clear();
    for (const id of ids) {
      const f = this.series.get(id);
      if (!f) continue;
      try {
        await fs.mkdir(this.dir, { recursive: true });
        const file = path.join(this.dir, `${id}.json`);
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.writeFile(tmp, JSON.stringify(f));
        await fs.rename(tmp, file);
      } catch {
        /* caché best-effort */
      }
    }
  }
}
