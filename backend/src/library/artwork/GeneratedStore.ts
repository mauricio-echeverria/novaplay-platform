import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ID_PATTERN } from '../ids.js';

/** Subir al cambiar el diseño/algoritmo: invalida los assets generados. */
export const GENERATOR_VERSION = 7;

type ArtworkOriginKind = 'auto' | 'admin-regenerated' | 'admin-selected' | 'admin-restored' | 'tmdb';

/** Procedencia de una imagen descargada de un proveedor externo (hoy solo TMDB). */
export interface ArtworkProvider {
  name: 'tmdb';
  tmdbId: number;
  mediaType: 'tv' | 'movie';
  /** Ruta de la imagen en TMDB (identificador estable, p. ej. "/abc.jpg"). */
  filePath: string;
  /** Idioma de la imagen (ISO 639-1) o null si no lleva texto. */
  language: string | null;
  /** Resolución original en TMDB y tras guardarla. */
  width: number;
  height: number;
  downloadedAt: number;
}

export interface ArtworkOrigin {
  kind: ArtworkOriginKind;
  at: number;
  /** Fotograma de origen (si se conoce). */
  source?: { season: number; episode: number; seconds: number };
  /** Versión del generador que escribió la imagen (solo si se conoce: no se inventa para las históricas). */
  generator?: number;
  /** SHA-256 de la imagen escrita. */
  sha256?: string;
  /** Aprobada por el administrador. */
  approved?: boolean;
  /** Bloqueada: ninguna regeneración automática la sustituye. */
  locked?: boolean;
  /** Archivo del historial que contiene la versión que esta reemplazó. */
  previous?: string;
  /** Solo si kind === 'tmdb'. */
  provider?: ArtworkProvider;
}

const HISTORY_LIMIT = 5;

export interface GeneratedMeta {
  /** Origen de cada elemento (poster, backdrop, season-NN). Los 'admin-*' están fijados: no se regeneran solos. */
  origin?: Record<string, ArtworkOrigin>;
  /** Motor que generó el conjunto (2 = selección y recorte inteligentes). */
  engine?: number;
  version: number;
  /** Nombre con el que se generó (si cambia, se regenera). */
  name: string;
  /** Elementos que se intentaron generar y fallaron (no se reintenta hasta cambiar versión/nombre). */
  failed: string[];
}

/**
 * Carpeta data/generated-artwork/<seriesId>/ con poster.jpg, backdrop.jpg, season-NN.jpg, poster.svg y meta.json.
 * Todo lo que escribe el backend va aquí: `media/` nunca se toca.
 */
export class GeneratedStore {
  constructor(readonly root: string) {}

  dir(seriesId: string): string {
    if (!ID_PATTERN.test(seriesId)) throw new Error('seriesId inválido');
    return path.join(this.root, seriesId);
  }

  file(seriesId: string, name: string): string {
    return path.join(this.dir(seriesId), name);
  }

  readMeta(seriesId: string): GeneratedMeta | null {
    try {
      const m = JSON.parse(fsSync.readFileSync(this.file(seriesId, 'meta.json'), 'utf8')) as GeneratedMeta;
      return m && typeof m.version === 'number' && Array.isArray(m.failed) ? m : null;
    } catch {
      return null;
    }
  }

  async writeMeta(seriesId: string, meta: GeneratedMeta): Promise<void> {
    await this.writeAtomic(this.file(seriesId, 'meta.json'), JSON.stringify(meta));
  }

  /** Escritura atómica: nunca se sirve un archivo a medias. */
  async writeAtomic(file: string, data: Buffer | string): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  }

  async exists(file: string): Promise<boolean> {
    try {
      const st = await fs.stat(file);
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  }

  async remove(file: string): Promise<void> {
    await fs.rm(file, { force: true });
  }

  historyDir(seriesId: string): string {
    return path.join(this.dir(seriesId), 'history');
  }

  candidatesDir(seriesId: string): string {
    return path.join(this.dir(seriesId), 'candidates');
  }

  /** Copia la versión actual al historial (máx. HISTORY_LIMIT por tipo) antes de reemplazarla. */
  async archive(seriesId: string, kind: 'poster' | 'backdrop', origin: string): Promise<string | null> {
    const cur = this.file(seriesId, `${kind}.jpg`);
    if (!(await this.exists(cur))) return null;
    const dir = this.historyDir(seriesId);
    await fs.mkdir(dir, { recursive: true });
    const name = `${kind}-${Date.now()}-${origin.replace(/[^a-z]/g, '')}.jpg`;
    await fs.copyFile(cur, path.join(dir, name));
    const mine = (await fs.readdir(dir)).filter((f) => f.startsWith(`${kind}-`)).sort();
    for (const old of mine.slice(0, Math.max(0, mine.length - HISTORY_LIMIT))) await fs.rm(path.join(dir, old), { force: true });
    return name;
  }

  async listHistory(seriesId: string): Promise<Array<{ file: string; kind: 'poster' | 'backdrop'; at: number; origin: string }>> {
    try {
      const names = await fs.readdir(this.historyDir(seriesId));
      return names
        .map((f) => /^(poster|backdrop)-(\d+)-([a-z]+)\.jpg$/.exec(f))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => ({ file: m[0], kind: m[1] as 'poster' | 'backdrop', at: Number(m[2]), origin: m[3]! }))
        .sort((a, b) => b.at - a.at);
    } catch {
      return [];
    }
  }

  /** Elimina las carpetas de series que ya no existen. */
  async pruneSeries(keep: Set<string>): Promise<void> {
    let names: string[];
    try {
      names = await fs.readdir(this.root);
    } catch {
      return;
    }
    for (const n of names) if (ID_PATTERN.test(n) && !keep.has(n)) await fs.rm(path.join(this.root, n), { recursive: true, force: true });
  }
}
