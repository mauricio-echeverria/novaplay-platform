import { describe, expect, it } from 'vitest';
import { activityBySeries } from '../src/lib/discovery';
import { recommend } from '../src/lib/recommend';
import type { ProgressEntry } from '../src/state/progress';
import type { SeriesDto } from '../src/types/api';

const mk = (id: string, genres: string[], episodeCount = 10): SeriesDto => ({ id, name: id, genres, seasonCount: 1, episodeCount, addedAt: 1, posterUrl: null, backdropUrl: null, logoUrl: null, hasCustomPoster: false, hasCustomBackdrop: false, artworkSource: 'none' });
const pr = (seriesId: string, n: number, completed = true): ProgressEntry => ({ episodeId: `${seriesId}-${n}`, seriesId, seriesName: seriesId, season: 1, number: n, title: '', position: 100, duration: 1000, updatedAt: 5, completed });
const lib = [mk('Vista', ['Acción', 'Fantasía']), mk('A', ['Acción', 'Fantasía']), mk('B', ['Romance']), mk('C', ['Acción']), mk('D', ['Terror'])];
const act = (p: ProgressEntry[]) => activityBySeries(lib, Object.fromEntries(p.map((x) => [x.episodeId, x])));

describe('recomendaciones locales', () => {
  it('sin historial ni favoritos no personaliza', () => expect(recommend(lib, { favorites: new Set(), activity: act([]) })).toEqual([]));
  it('recomienda series sin empezar con motivo real y excluye lo ya visto/favorito', () => {
    const r = recommend(lib, { favorites: new Set(), activity: act([pr('Vista', 1), pr('Vista', 2)]) });
    expect(r.map((x) => x.series.id)).toEqual(['A', 'C']); // B (Romance) y D (Terror) no comparten géneros
    expect(r[0]!.reason).toBe('Porque viste Vista');
    expect(r[1]!.reason).toBe('Porque te gusta Acción');
    expect(r.some((x) => x.series.id === 'Vista')).toBe(false);
  });
  it('favoritos: motivo «Similar a tus favoritos»', () => {
    const r = recommend(lib, { favorites: new Set(['B']), activity: act([]) });
    expect(r).toEqual([]); // nada comparte Romance
    const r2 = recommend(lib, { favorites: new Set(['Vista']), activity: act([]) });
    expect(r2[0]!.reason).toBe('Similar a tus favoritos: Vista');
  });
  it('las series ya empezadas no se recomiendan', () => {
    const r = recommend(lib, { favorites: new Set(), activity: act([pr('Vista', 1), pr('A', 1)]) });
    expect(r.some((x) => x.series.id === 'A')).toBe(false);
  });
});
