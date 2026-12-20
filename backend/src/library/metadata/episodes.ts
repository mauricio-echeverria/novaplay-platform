import fs from 'node:fs/promises';
import path from 'node:path';
import type { EpisodeMetadata, EpisodeTitleOrigin } from '../types.js';
import { episodeKey } from './provider.js';

export const MAX_EPISODES_BYTES = 2 * 1024 * 1024;
const KEY = /^S(\d{1,3})E(\d{1,4})$/i;
const ORIGINS: readonly EpisodeTitleOrigin[] = ['latam', 'spain', 'original', 'translation'];
const AIR_DATE = /^\d{4}-\d{2}-\d{2}$/;

const pick = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

function validDate(v: unknown): string | undefined {
  if (typeof v !== 'string' || !AIR_DATE.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? undefined : v;
}

/** Normaliza UNA entrada; devuelve undefined si no aporta ningún dato útil. */
export function sanitizeEpisode(raw: unknown): EpisodeMetadata | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: EpisodeMetadata = {
    title: pick(r.title, 200),
    originalTitle: pick(r.originalTitle, 200),
    description: pick(r.description, 1200),
    airDate: validDate(r.airDate),
    titleOrigin: ORIGINS.find((o) => o === r.titleOrigin),
    preferredFile: pick(r.preferredFile, 300),
  };
  const clean = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as EpisodeMetadata;
  // Un título que solo repite «Episodio 3» no aporta nada y se descarta.
  if (clean.title && /^(?:episodio|episode|cap[ií]tulo)\s*\d+$/i.test(clean.title)) delete clean.title;
  return clean.title || clean.description || clean.originalTitle || clean.airDate || clean.preferredFile ? clean : undefined;
}

/**
 * Valida el contenido de episodes.json. Las entradas inválidas se ignoran una a una (nunca invalidan el resto)
 * y la clave debe ser "S01E01" (temporada + número): nunca se aceptan identificadores basados en el título.
 */
export function sanitizeEpisodes(raw: unknown): Map<string, EpisodeMetadata> {
  const out = new Map<string, EpisodeMetadata>();
  if (typeof raw !== 'object' || raw === null) return out;
  const eps = (raw as Record<string, unknown>).episodes;
  if (typeof eps !== 'object' || eps === null || Array.isArray(eps)) return out;
  for (const [key, value] of Object.entries(eps)) {
    const m = KEY.exec(key.trim());
    if (!m) continue;
    const meta = sanitizeEpisode(value);
    if (meta) out.set(episodeKey(Number(m[1]), Number(m[2])), meta);
  }
  return out;
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  value: Map<string, EpisodeMetadata>;
}
const cache = new Map<string, CacheEntry>();

/** Lee episodes.json de una serie con caché por (ruta, mtime, tamaño): un refresh sin cambios no reparsea nada. */
export async function readEpisodesFile(seriesDir: string): Promise<Map<string, EpisodeMetadata>> {
  const file = path.join(seriesDir, 'episodes.json');
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    cache.delete(file);
    return new Map();
  }
  if (!stat.isFile() || stat.size > MAX_EPISODES_BYTES) return new Map();
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value;
  let value = new Map<string, EpisodeMetadata>();
  try {
    value = sanitizeEpisodes(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    value = new Map(); // JSON inválido: se ignora, la serie sigue mostrando «Episodio N»
  }
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value });
  return value;
}
