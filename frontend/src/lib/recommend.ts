import { canonicalGenre, contentType, type SeriesActivity } from './discovery';
import type { SeriesDto } from '../types/api';

export interface Recommendation { series: SeriesDto; reason: string; score: number }

interface Ctx { favorites: Set<string>; activity: Map<string, SeriesActivity> }

const genresOf = (s: SeriesDto) => new Set(s.genres.map(canonicalGenre));
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((g) => b.has(g));

/**
 * Recomendaciones locales y explicables a partir del perfil activo (favoritos + lo visto). Sin IA ni servicios externos.
 * Candidatas: series sin empezar. Cada recomendación cita el motivo real (una serie vista/favorita con géneros en común, o el género preferido).
 * Sin historial ni favoritos devuelve [] (el llamante muestra descubrimiento general, sin fingir personalización).
 */
export function recommend(series: SeriesDto[], ctx: Ctx, limit = 12): Recommendation[] {
  // «Fuentes»: series que el perfil ha visto (≥1 episodio visto o en progreso) o marcado como favoritas.
  const sources = series
    .map((s) => {
      const a = ctx.activity.get(s.id);
      const fav = ctx.favorites.has(s.id);
      const done = a?.state === 'completed';
      const touched = (a?.watched ?? 0) + (a?.inProgress ?? 0) > 0;
      if (!fav && !touched) return null;
      const progress = a ? Math.min(1, a.watched / Math.max(1, s.episodeCount)) : 0;
      const weight = (fav ? 2 : 0) + (done ? 1.5 : 0) + progress + (touched ? 0.5 : 0);
      return { s, genres: genresOf(s), weight, fav, done };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  if (sources.length === 0) return [];

  const genreWeight = new Map<string, number>();
  for (const src of sources) for (const g of src.genres) genreWeight.set(g, (genreWeight.get(g) ?? 0) + src.weight);

  const out: Recommendation[] = [];
  for (const cand of series) {
    const state = ctx.activity.get(cand.id)?.state ?? 'unstarted';
    if (state !== 'unstarted' || ctx.favorites.has(cand.id)) continue;
    const g = genresOf(cand);
    let score = 0;
    for (const x of g) score += genreWeight.get(x) ?? 0;
    if (score <= 0) continue;
    // Misma clasificación (anime/TV…) que lo que ve el perfil: ligero refuerzo, nunca decide solo.
    const ct = contentType(cand);
    if (ct && sources.some((src) => contentType(src.s) === ct)) score *= 1.1;

    // Motivo: la fuente con más géneros en común (a igualdad, la de más peso). Favorita > vista.
    let best: { src: (typeof sources)[number]; shared: string[] } | null = null;
    for (const src of sources) {
      const shared = overlap(g, src.genres);
      if (shared.length === 0) continue;
      if (!best || shared.length > best.shared.length || (shared.length === best.shared.length && src.weight > best.src.weight)) best = { src, shared };
    }
    if (!best) continue;
    const topGenre = [...best.shared].sort((a, b) => (genreWeight.get(b) ?? 0) - (genreWeight.get(a) ?? 0))[0]!;
    const reason = best.shared.length >= 2 || best.src.fav
      ? best.src.fav ? `Similar a tus favoritos: ${best.src.s.name}` : `Porque viste ${best.src.s.name}`
      : `Porque te gusta ${topGenre}`;
    out.push({ series: cand, reason, score });
  }
  return out.sort((a, b) => b.score - a.score || a.series.name.localeCompare(b.series.name, 'es')).slice(0, limit);
}
