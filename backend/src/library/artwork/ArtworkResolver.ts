import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/** Extensiones permitidas, en orden de preferencia dentro de un mismo nombre. */
const IMAGE_EXTENSIONS = ['.jpg', '.png', '.jpeg', '.webp'] as const;
const LOGO_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg'] as const;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const POSTER_NAMES = ['poster', 'cover', 'folder']; // luego: <nombre-de-la-serie>
const BACKDROP_NAMES = ['backdrop', 'banner', 'fanart', 'background'];
const LOGO_NAMES = ['logo'];
const SEASON_POSTER_NAMES = ['season-poster', 'poster', 'cover', 'folder'];
/** Sufijos tolerados junto al nombre de la serie: "Log Horizon poster.jpg". */
const SERIES_NAME_SUFFIXES = ['', 'poster', 'cover', 'folder', 'portada'];

export type ImageKind = 'poster' | 'backdrop' | 'logo' | 'season-poster';

export interface LocalImage {
  /** Ruta absoluta INTERNA. Nunca se serializa hacia el cliente. */
  path: string;
  size: number;
  mtimeMs: number;
  width: number;
  height: number;
}

export interface RejectedImage {
  file: string;
  kind: ImageKind;
  reason: string;
}

export interface LocalArtwork {
  poster?: LocalImage;
  backdrop?: LocalImage;
  logo?: LocalImage;
  rejected: RejectedImage[];
}

/** Minúsculas, sin acentos ni separadores: "Log_Horizon" == "log horizon" == "LogHorizon". */
export function normalizeKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Comprueba la firma binaria (JPEG/PNG/WebP): una extensión .jpg no basta para fiarse del contenido. */
export function hasImageSignature(head: Buffer): boolean {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true; // JPEG
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true; // PNG
  return head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP';
}

/** Reglas de dimensiones/proporción por tipo. Devuelven el motivo del rechazo o null si es válida. */
function checkDimensions(kind: ImageKind, w: number, h: number): string | null {
  const ratio = w / h;
  const r = ratio.toFixed(2);
  switch (kind) {
    case 'poster':
    case 'season-poster':
      if (w < 200 || h < 200) return `demasiado pequeña (${w}×${h}; mínimo 200×200)`;
      if (ratio > 1) return `es apaisada (${w}×${h}, proporción ${r}); un poster debe ser vertical, idealmente 2:3 (1000×1500)`;
      if (ratio < 0.4) return `proporción ${r} demasiado estrecha para un poster`;
      return null;
    case 'backdrop':
      if (w < 640) return `demasiado pequeña (${w}×${h}; mínimo 640 de ancho)`;
      if (ratio < 1.3) return `no es apaisada (${w}×${h}, proporción ${r}); un backdrop debe ser horizontal, idealmente 16:9 (1920×1080)`;
      if (ratio > 4) return `proporción ${r} demasiado panorámica`;
      return null;
    case 'logo':
      if (w < 64 || h < 16) return `demasiado pequeño (${w}×${h})`;
      return null;
  }
}

interface Probed {
  ok: boolean;
  width: number;
  height: number;
}

/**
 * Descubre y valida imágenes locales en la carpeta RAÍZ de una serie (o de una temporada).
 * Solo lectura; ignora enlaces simbólicos (Dirent.isFile() es falso para ellos).
 * Valida firma binaria, dimensiones y proporción: una imagen inválida se omite y se informa.
 */
export class ArtworkResolver {
  // Resultado de decodificar la cabecera, cacheado por ruta+tamaño+mtime para no releer en cada escaneo.
  private readonly probed = new Map<string, Probed>();

  async resolve(seriesDir: string, seriesNames: string[]): Promise<LocalArtwork> {
    const files = await this.index(seriesDir);
    const rejected: RejectedImage[] = [];
    const nameKeys = [...new Set(seriesNames.map(normalizeKey).filter((k) => k.length > 0))];
    const posterBases = [...POSTER_NAMES, ...nameKeys.flatMap((n) => SERIES_NAME_SUFFIXES.map((suffix) => n + suffix))];
    return {
      poster: await this.pick(seriesDir, files, posterBases, IMAGE_EXTENSIONS, 'poster', rejected),
      backdrop: await this.pick(seriesDir, files, BACKDROP_NAMES, IMAGE_EXTENSIONS, 'backdrop', rejected),
      logo: await this.pick(seriesDir, files, LOGO_NAMES, LOGO_EXTENSIONS, 'logo', rejected),
      rejected,
    };
  }

  /** Poster de una temporada dentro de su carpeta ("Season 01/season-poster.jpg"). */
  async resolveSeasonPoster(seasonDir: string): Promise<{ poster?: LocalImage; rejected: RejectedImage[] }> {
    const files = await this.index(seasonDir);
    const rejected: RejectedImage[] = [];
    return { poster: await this.pick(seasonDir, files, SEASON_POSTER_NAMES, IMAGE_EXTENSIONS, 'season-poster', rejected), rejected };
  }

  /** clave normalizada + extensión -> nombre real (orden estable por nombre si hay colisiones) */
  private async index(dir: string): Promise<Map<string, string>> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return new Map();
    }
    const files = new Map<string, string>();
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!e.isFile() || e.name.startsWith('.')) continue;
      const ext = path.extname(e.name).toLowerCase();
      if (!(IMAGE_EXTENSIONS as readonly string[]).includes(ext)) continue;
      const key = `${normalizeKey(path.basename(e.name, path.extname(e.name)))}${ext}`;
      if (!files.has(key)) files.set(key, e.name);
    }
    return files;
  }

  private async pick(
    dir: string,
    files: Map<string, string>,
    bases: string[],
    exts: readonly string[],
    kind: ImageKind,
    rejected: RejectedImage[],
  ): Promise<LocalImage | undefined> {
    for (const base of bases) {
      const key = normalizeKey(base);
      for (const ext of exts) {
        const name = files.get(`${key}${ext}`);
        if (!name) continue;
        const res = await this.validate(path.join(dir, name), kind);
        if (typeof res === 'string') {
          if (!rejected.some((r) => r.file === name && r.kind === kind)) rejected.push({ file: name, kind, reason: res });
        } else return res;
      }
    }
    return undefined;
  }

  /** LocalImage si es válida; si no, el motivo (string). */
  private async validate(file: string, kind: ImageKind): Promise<LocalImage | string> {
    let st;
    try {
      st = await fs.lstat(file); // lstat: no seguir symlinks
    } catch {
      return 'no se puede leer';
    }
    if (!st.isFile()) return 'no es un archivo regular';
    if (st.size === 0) return 'archivo vacío';
    if (st.size > MAX_IMAGE_BYTES) return 'supera 25 MB';

    const cacheKey = `${file}:${st.size}:${st.mtimeMs}`;
    let probed = this.probed.get(cacheKey);
    if (!probed) probed = await this.probe(file);
    this.probed.set(cacheKey, probed);
    if (!probed.ok) return 'no es una imagen JPEG, PNG o WebP válida';

    const reason = checkDimensions(kind, probed.width, probed.height);
    return reason ?? { path: file, size: st.size, mtimeMs: st.mtimeMs, width: probed.width, height: probed.height };
  }

  private async probe(file: string): Promise<Probed> {
    const bad: Probed = { ok: false, width: 0, height: 0 };
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const head = Buffer.alloc(12);
      const { bytesRead } = await handle.read(head, 0, 12, 0);
      if (!hasImageSignature(head.subarray(0, bytesRead))) return bad;
    } catch {
      return bad;
    } finally {
      await handle?.close();
    }
    try {
      const m = await sharp(file, { failOn: 'error' }).metadata();
      if (!m.width || !m.height || !['jpeg', 'png', 'webp'].includes(m.format ?? '')) return bad;
      const rotated = (m.orientation ?? 1) >= 5; // EXIF girada 90°
      return { ok: true, width: rotated ? m.height : m.width, height: rotated ? m.width : m.height };
    } catch {
      return bad;
    }
  }
}
