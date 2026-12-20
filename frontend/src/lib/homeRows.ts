import { TYPE_LABEL, canonicalGenre, contentType, type ContentType, type SeriesActivity } from './discovery';
import { recommend, type Recommendation } from './recommend';
import type { SeriesDto } from '../types/api';

export interface HomeRow { key: string; title: string; series: SeriesDto[]; seeAll?: string; reasons?: Map<string, string> }

export const MIN_ROW = 4;
const ROW_LIMIT = 15;
/** Una serie aparece como mucho en este número de filas dinámicas (evita repetir las mismas carátulas). */
export const MAX_REPEAT = 2;

const GENRE_ROWS: Array<{ key: string; title: string; genres: string[] }> = [
  { key: 'accion', title: 'Acción y aventura', genres: ['Acción', 'Aventura'] },
  { key: 'fantasia', title: 'Fantasía', genres: ['Fantasía', 'Fantasía oscura'] },
  { key: 'terror', title: 'Terror y sobrenatural', genres: ['Terror', 'Sobrenatural'] },
  { key: 'romance', title: 'Romance', genres: ['Romance'] },
  { key: 'comedia', title: 'Comedia', genres: ['Comedia'] },
];

/**
 * Filas dinámicas del Inicio (después de «Continuar viendo»). Solo aparecen con ≥ MIN_ROW series distintas y sin repetir en exceso:
 * cada fila prefiere series aún no mostradas y ninguna serie sale en más de MAX_REPEAT filas.
 */
export function buildHomeRows(series: SeriesDto[], ctx: { favorites: Set<string>; activity: Map<string, SeriesActivity>; reco?: Recommendation[] }): HomeRow[] {
  const rows: HomeRow[] = [];
  const used = new Map<string, number>();
  const add = (key: string, title: string, candidates: SeriesDto[], opts: { seeAll?: string; reasons?: Map<string, string>; keepOrder?: boolean } = {}) => {
    const eligible = candidates.filter((s) => (used.get(s.id) ?? 0) < MAX_REPEAT);
    const fresh = eligible.filter((s) => !used.has(s.id));
    // Con orden propio (recomendaciones, progreso) se respeta; en el resto, primero lo no mostrado.
    const ordered = opts.keepOrder ? eligible : [...fresh, ...eligible.filter((s) => used.has(s.id))];
    const picked = ordered.slice(0, ROW_LIMIT);
    // Una fila que casi solo repite lo ya mostrado no aporta: exige ≥ MIN_ROW series y al menos la mitad nuevas.
    if (picked.length < MIN_ROW || picked.filter((s) => !used.has(s.id)).length < Math.ceil(picked.length / 2)) return;
    for (const s of picked) used.set(s.id, (used.get(s.id) ?? 0) + 1);
    rows.push({ key, title, series: picked, ...(opts.seeAll ? { seeAll: opts.seeAll } : {}), ...(opts.reasons ? { reasons: opts.reasons } : {}) });
  };

  const state = (s: SeriesDto) => ctx.activity.get(s.id)?.state ?? 'unstarted';
  const byPlayed = (a: SeriesDto, b: SeriesDto) => (ctx.activity.get(b.id)?.lastPlayed ?? 0) - (ctx.activity.get(a.id)?.lastPlayed ?? 0);
  const byRecent = (a: SeriesDto, b: SeriesDto) => b.addedAt - a.addedAt;

  add('in-progress', 'Series en progreso', series.filter((s) => state(s) === 'in-progress').sort(byPlayed), { seeAll: '/series?estado=in-progress', keepOrder: true });
  const reco = ctx.reco ?? recommend(series, ctx);
  if (reco.length) add('recommended', 'Recomendadas para ti', reco.map((r) => r.series), { reasons: new Map(reco.map((r) => [r.series.id, r.reason])), keepOrder: true });
  // Solo con historial: sin él «todo está pendiente» y la fila no dice nada.
  if (series.some((s) => state(s) !== 'unstarted')) add('unstarted', 'Pendientes por comenzar', series.filter((s) => state(s) === 'unstarted').sort(byRecent), { seeAll: '/series?estado=unstarted' });

  // Por tipo: solo si el tipo NO es toda la biblioteca (una fila «Anime» con el 100 % de las series no distingue nada).
  const types = new Map<ContentType, SeriesDto[]>();
  for (const s of series) {
    const t = contentType(s);
    if (t) types.set(t, [...(types.get(t) ?? []), s]);
  }
  for (const [t, list] of types) if (list.length < series.length) add(`type-${t}`, TYPE_LABEL[t], list.sort(byRecent), { seeAll: `/series?tipo=${t}` });

  for (const g of GENRE_ROWS) {
    const wanted = new Set(g.genres.map(canonicalGenre));
    add(`genre-${g.key}`, g.title, series.filter((s) => s.genres.some((x) => wanted.has(canonicalGenre(x)))).sort(byRecent), { seeAll: `/series?genero=${encodeURIComponent(g.genres[0]!)}` });
  }
  return rows;
}
