import type { SeriesDto } from '../types/api';

/** Serie o película adaptada (las películas aportan `durationSeconds`). */
export type Discoverable = SeriesDto & { durationSeconds?: number | null };
import { normalizeText } from './format';
import type { ProgressEntry } from '../state/progress';

/** Sinónimos → género canónico. La clave va normalizada (sin tildes, minúsculas). No asocia series con géneros: solo unifica nombres. */
const GENRE_SYNONYMS: Record<string, string> = {
  scifi: 'Ciencia ficción', 'sci fi': 'Ciencia ficción', 'science fiction': 'Ciencia ficción', 'ciencia ficcion': 'Ciencia ficción', 'cienciaficcion': 'Ciencia ficción',
  action: 'Acción', accion: 'Acción', adventure: 'Aventura', aventuras: 'Aventura', comedy: 'Comedia', fantasy: 'Fantasía', fantasia: 'Fantasía',
  horror: 'Terror', romance: 'Romance', drama: 'Drama', mystery: 'Misterio', supernatural: 'Sobrenatural', sports: 'Deportes', deporte: 'Deportes',
  thriller: 'Suspenso', suspense: 'Suspenso', 'slice of life': 'Vida cotidiana',
};

/** Etiqueta canónica de un género (unifica mayúsculas, tildes e idiomas conocidos). */
export function canonicalGenre(raw: string): string {
  const t = raw.trim();
  const key = normalizeText(t);
  return GENRE_SYNONYMS[key] ?? (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
}

export type ContentType = 'anime' | 'tv' | 'western-animation' | 'live-action';
const CONTENT_TYPES: ContentType[] = ['anime', 'tv', 'western-animation', 'live-action'];
export const TYPE_LABEL: Record<ContentType, string> = { anime: 'Anime', tv: 'Series TV', 'western-animation': 'Animación occidental', 'live-action': 'Acción real' };
/** Películas: animación vs acción real (según `contentType` verificado, nunca por idioma). */
export const MOVIE_TYPE_LABEL: Record<ContentType, string> = { anime: 'Animación (anime)', tv: 'Series TV', 'western-animation': 'Animación occidental', 'live-action': 'Acción real' };
/** Tipo de contenido: SOLO el `contentType` verificado en metadata.json. El idioma original NO implica anime; sin dato (o «unknown») → null. */
export function contentType(s: Pick<SeriesDto, 'contentType'>): ContentType | null {
  return s.contentType && CONTENT_TYPES.includes(s.contentType as ContentType) ? (s.contentType as ContentType) : null;
}

export type Resolution = '480p' | '720p' | '1080p' | '1440p' | '4K' | 'unknown';
const RESOLUTIONS: Resolution[] = ['480p', '720p', '1080p', '1440p', '4K', 'unknown'];
export const RESOLUTION_LABEL: Record<Resolution, string> = { '480p': '480p o menos', '720p': '720p', '1080p': '1080p', '1440p': '1440p', '4K': '4K', unknown: 'Desconocida' };
/** Una serie con episodios de varias resoluciones aparece en CADA resolución en la que tenga al menos un episodio disponible. */
const seriesResolutions = (s: Pick<SeriesDto, 'resolutions'>): Resolution[] => RESOLUTIONS.filter((r) => (s.resolutions?.[r] ?? 0) > 0);

export type WatchState = 'unstarted' | 'in-progress' | 'completed';
export interface SeriesActivity { watched: number; inProgress: number; lastPlayed: number; state: WatchState }

/** Actividad por serie a partir del progreso del perfil activo (o del local en modo legado). */
export function activityBySeries(series: Pick<SeriesDto, 'id' | 'episodeCount'>[], progress: Record<string, ProgressEntry>): Map<string, SeriesActivity> {
  const acc = new Map<string, { watched: number; inProgress: number; lastPlayed: number }>();
  for (const e of Object.values(progress)) {
    const a = acc.get(e.seriesId) ?? { watched: 0, inProgress: 0, lastPlayed: 0 };
    if (e.completed) a.watched++;
    else if (e.position >= 10) a.inProgress++;
    a.lastPlayed = Math.max(a.lastPlayed, e.updatedAt);
    acc.set(e.seriesId, a);
  }
  const out = new Map<string, SeriesActivity>();
  for (const s of series) {
    const a = acc.get(s.id) ?? { watched: 0, inProgress: 0, lastPlayed: 0 };
    const state: WatchState = s.episodeCount > 0 && a.watched >= s.episodeCount ? 'completed' : a.watched > 0 || a.inProgress > 0 ? 'in-progress' : 'unstarted';
    out.set(s.id, { ...a, state });
  }
  return out;
}

export type SortKey = 'az' | 'za' | 'recent' | 'year' | 'episodes' | 'played' | 'duration';
const SORT_KEYS: SortKey[] = ['az', 'za', 'recent', 'year', 'episodes', 'played', 'duration'];
/** Películas: duración (min) en cubos. Las series no tienen duración propia. */
export type DurationBucket = 'short' | 'medium' | 'long';
export const DURATION_LABEL: Record<DurationBucket, string> = { short: 'Menos de 90 min', medium: '90 a 120 min', long: 'Más de 120 min' };
export const durationBucket = (seconds: number | null | undefined): DurationBucket | null => (!seconds || seconds <= 0 ? null : seconds < 5400 ? 'short' : seconds <= 7200 ? 'medium' : 'long');
export interface Filters {
  type: ContentType | null;
  resolution: Resolution | null;
  genres: string[];
  decade: number | null; // 2010 = 2010–2019
  year: number | null;
  watch: WatchState | null;
  favorites: boolean;
  recent: boolean;
  duration: DurationBucket | null;
  sort: SortKey;
}
export const EMPTY_FILTERS: Filters = { type: null, resolution: null, genres: [], decade: null, year: null, watch: null, favorites: false, recent: false, duration: null, sort: 'az' };
const RECENT_MS = 30 * 24 * 3600 * 1000;

export interface Facets { types: Array<{ key: ContentType; count: number }>; resolutions: Array<{ key: Resolution; count: number }>; genres: Array<{ name: string; count: number }>; decades: Array<{ decade: number; count: number }>; years: Array<{ year: number; count: number }>; durations: Array<{ key: DurationBucket; count: number }> }

/** Facetas dinámicas: solo valores con contenido real. */
export function buildFacets(series: Discoverable[]): Facets {
  const du = new Map<DurationBucket, number>();
  const g = new Map<string, number>();
  const d = new Map<number, number>();
  const yr = new Map<number, number>();
  const t = new Map<ContentType, number>();
  const rs = new Map<Resolution, number>();
  for (const s of series) {
    for (const name of new Set(s.genres.map(canonicalGenre))) g.set(name, (g.get(name) ?? 0) + 1);
    if (s.year) yr.set(s.year, (yr.get(s.year) ?? 0) + 1);
    if (s.year) d.set(Math.floor(s.year / 10) * 10, (d.get(Math.floor(s.year / 10) * 10) ?? 0) + 1);
    const ty = contentType(s);
    if (ty) t.set(ty, (t.get(ty) ?? 0) + 1);
    for (const r of seriesResolutions(s)) rs.set(r, (rs.get(r) ?? 0) + 1);
    const db = durationBucket(s.durationSeconds);
    if (db) du.set(db, (du.get(db) ?? 0) + 1);
  }
  return {
    types: CONTENT_TYPES.filter((k) => t.has(k)).map((key) => ({ key, count: t.get(key)! })),
    resolutions: RESOLUTIONS.filter((k) => rs.has(k)).map((key) => ({ key, count: rs.get(key)! })),
    genres: [...g].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')),
    years: [...yr].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year),
    decades: [...d].map(([decade, count]) => ({ decade, count })).sort((a, b) => b.decade - a.decade),
    durations: (['short', 'medium', 'long'] as DurationBucket[]).filter((k) => du.has(k)).map((key) => ({ key, count: du.get(key)! })),
  };
}

export function applyFilters<T extends Discoverable>(series: T[], f: Filters, ctx: { favorites: Set<string>; activity: Map<string, SeriesActivity>; now?: number }): T[] {
  const now = ctx.now ?? Date.now();
  const wanted = f.genres.map((x) => canonicalGenre(x));
  const out = series.filter((s) => {
    if (f.type && contentType(s) !== f.type) return false;
    if (f.resolution && !seriesResolutions(s).includes(f.resolution)) return false;
    if (wanted.length) {
      const have = new Set(s.genres.map(canonicalGenre));
      if (!wanted.every((w) => have.has(w))) return false;
    }
    if (f.decade !== null && !(s.year && Math.floor(s.year / 10) * 10 === f.decade)) return false;
    if (f.year !== null && s.year !== f.year) return false;
    if (f.watch && ctx.activity.get(s.id)?.state !== f.watch) return false;
    if (f.favorites && !ctx.favorites.has(s.id)) return false;
    if (f.recent && now - s.addedAt > RECENT_MS) return false;
    if (f.duration && durationBucket(s.durationSeconds) !== f.duration) return false;
    return true;
  });
  const by = (cmp: (a: T, b: T) => number) => out.sort((a, b) => cmp(a, b) || a.name.localeCompare(b.name, 'es'));
  switch (f.sort) {
    case 'za': return out.sort((a, b) => b.name.localeCompare(a.name, 'es'));
    case 'recent': return by((a, b) => b.addedAt - a.addedAt);
    case 'year': return by((a, b) => (b.year ?? 0) - (a.year ?? 0));
    case 'episodes': return by((a, b) => b.episodeCount - a.episodeCount);
    case 'duration': return by((a, b) => (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0));
    case 'played': return by((a, b) => (ctx.activity.get(b.id)?.lastPlayed ?? 0) - (ctx.activity.get(a.id)?.lastPlayed ?? 0));
    default: return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }
}

/** (De)serialización en la URL: los filtros sobreviven a entrar en una serie y volver atrás. */
export function filtersToParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.type) p.set('tipo', f.type);
  if (f.resolution) p.set('resolucion', f.resolution);
  if (f.genres.length) p.set('genero', f.genres.join('|'));
  if (f.decade !== null) p.set('decada', String(f.decade));
  if (f.year !== null) p.set('anio', String(f.year));
  if (f.watch) p.set('estado', f.watch);
  if (f.favorites) p.set('favoritas', '1');
  if (f.recent) p.set('recientes', '1');
  if (f.duration) p.set('duracion', f.duration);
  if (f.sort !== 'az') p.set('orden', f.sort);
  return p;
}
export function filtersFromParams(p: URLSearchParams): Filters {
  const type = p.get('tipo');
  const watch = p.get('estado');
  const sort = p.get('orden') as SortKey | null;
  const decade = Number(p.get('decada'));
  const year = Number(p.get('anio'));
  return {
    type: CONTENT_TYPES.find((t) => t === type) ?? null,
    resolution: RESOLUTIONS.find((r) => r === p.get('resolucion')) ?? null,
    genres: (p.get('genero') ?? '').split('|').filter(Boolean),
    decade: Number.isInteger(decade) && decade > 1900 ? decade : null,
    year: Number.isInteger(year) && year > 1900 && year < 2200 ? year : null,
    watch: watch === 'unstarted' || watch === 'in-progress' || watch === 'completed' ? watch : null,
    favorites: p.get('favoritas') === '1',
    recent: p.get('recientes') === '1',
    duration: p.get('duracion') === 'short' || p.get('duracion') === 'medium' || p.get('duracion') === 'long' ? (p.get('duracion') as DurationBucket) : null,
    sort: sort && SORT_KEYS.includes(sort) ? sort : 'az',
  };
}
export const hasActiveFilters = (f: Filters) => !!(f.type || f.resolution || f.genres.length || f.decade !== null || f.year !== null || f.watch || f.favorites || f.recent || f.duration);

/** Filtros del panel «Filtros» (todos menos géneros y orden, que están en la barra). */
export const advancedCount = (f: Filters) => [f.type, f.resolution, f.decade, f.year, f.watch, f.duration].filter((x) => x !== null).length + (f.favorites ? 1 : 0) + (f.recent ? 1 : 0);
