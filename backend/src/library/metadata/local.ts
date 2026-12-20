import fs from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_TYPES } from '../types.js';
import type { EpisodeMetadata, SeriesMetadata, SeriesStatus, SeriesType } from '../types.js';
import { readEpisodesFile } from './episodes.js';
import type { MetadataProvider } from './provider.js';

const MAX_METADATA_BYTES = 256 * 1024;

function pickString(v: unknown, max = 2000): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

const TYPES: readonly SeriesType[] = ['series', 'movie', 'ova', 'special'];
const STATUSES: readonly SeriesStatus[] = ['finished', 'ongoing'];

function pickStrings(v: unknown, limit: number, max: number): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, max)).slice(0, limit);
  return out.length ? out : undefined;
}

export function sanitizeMetadata(raw: unknown): SeriesMetadata {
  if (typeof raw !== 'object' || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const year = typeof r.year === 'number' && Number.isInteger(r.year) ? r.year : undefined;
  const genres = Array.isArray(r.genres)
    ? r.genres.filter((g): g is string => typeof g === 'string' && g.trim() !== '').map((g) => g.trim()).slice(0, 8)
    : undefined;
  const out: SeriesMetadata = {
    title: pickString(r.title, 200) ?? pickString(r.name, 200),
    description: pickString(r.description) ?? pickString(r.overview),
    year,
    genres,
    originalTitle: pickString(r.originalTitle, 200),
    alternativeTitles: pickStrings(r.alternativeTitles, 8, 200),
    language: pickString(r.language, 12),
    studio: pickString(r.studio, 120),
    contentRating: pickString(r.contentRating, 40),
    director: pickString(r.director, 160),
    country: pickString(r.country, 80),
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(String(r.releaseDate ?? '')) ? String(r.releaseDate) : undefined,
    type: TYPES.find((t) => t === r.type),
    artworkTitle: pickString(r.artworkTitle, 40),
    contentType: CONTENT_TYPES.find((t) => t === r.contentType),
    status: STATUSES.find((t) => t === r.status),
    // Solo URLs http(s): son referencias de documentación, no se siguen jamás.
    sources: pickStrings(r.sources, 10, 300)?.filter((u) => /^https?:\/\//i.test(u)),
  };
  // Sin claves undefined: un metadata.json mínimo produce un objeto mínimo.
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))) as SeriesMetadata;
}

export class LocalMetadataProvider implements MetadataProvider {
  readonly name = 'local';

  loadEpisodes(seriesDir: string): Promise<Map<string, EpisodeMetadata>> {
    return readEpisodesFile(seriesDir);
  }

  async load(seriesDir: string): Promise<SeriesMetadata> {
    let entries;
    try {
      entries = await fs.readdir(seriesDir, { withFileTypes: true });
    } catch {
      return {};
    }
    const meta = entries.find((e) => e.isFile() && e.name.toLowerCase() === 'metadata.json');
    if (!meta) return {};
    const file = path.join(seriesDir, meta.name);
    try {
      const stat = await fs.stat(file);
      if (stat.size > MAX_METADATA_BYTES) return {};
      return sanitizeMetadata(JSON.parse(await fs.readFile(file, 'utf8')));
    } catch {
      return {}; // metadata.json inválido: se ignora, la serie sigue apareciendo
    }
  }
}
