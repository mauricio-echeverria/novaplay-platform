import { describe, expect, it } from 'vitest';
import { activityBySeries } from '../src/lib/discovery';
import { MAX_REPEAT, MIN_ROW, buildHomeRows } from '../src/lib/homeRows';
import type { ProgressEntry } from '../src/state/progress';
import type { SeriesDto } from '../src/types/api';

const mk = (id: string, genres: string[], o: Partial<SeriesDto> = {}): SeriesDto => ({ id, name: id, genres, seasonCount: 1, episodeCount: 10, addedAt: Number(id.replace(/\D/g, '')) || 1, posterUrl: null, backdropUrl: null, logoUrl: null, hasCustomPoster: false, hasCustomBackdrop: false, artworkSource: 'none', ...o });
const pr = (seriesId: string, n: number, completed = false): ProgressEntry => ({ episodeId: `${seriesId}-${n}`, seriesId, seriesName: seriesId, season: 1, number: n, title: '', position: 100, duration: 1000, updatedAt: 5, completed });
const act = (lib: SeriesDto[], p: ProgressEntry[] = []) => activityBySeries(lib, Object.fromEntries(p.map((x) => [x.episodeId, x])));

describe('filas dinámicas del inicio', () => {
  const lib = [
    ...Array.from({ length: 20 }, (_, i) => mk(`ac${i}`, ['Acción'], { contentType: 'anime' })),
    ...Array.from({ length: 15 }, (_, i) => mk(`co${i}`, ['Comedia'], { contentType: 'anime' })),
    ...Array.from({ length: 2 }, (_, i) => mk(`tv${i}`, ['Drama'], { contentType: 'tv' })),
  ];
  it('no genera filas vacías ni con menos de MIN_ROW series', () => {
    const rows = buildHomeRows(lib, { favorites: new Set(), activity: act(lib) });
    for (const r of rows) expect(r.series.length).toBeGreaterThanOrEqual(MIN_ROW);
    expect(rows.find((r) => r.key === 'genre-terror')).toBeUndefined();
    expect(rows.find((r) => r.key === 'type-tv')).toBeUndefined(); // solo 2
  });
  it('no repite una serie en más de MAX_REPEAT filas', () => {
    const rows = buildHomeRows(lib, { favorites: new Set(), activity: act(lib) });
    const count = new Map<string, number>();
    for (const r of rows) for (const s of r.series) count.set(s.id, (count.get(s.id) ?? 0) + 1);
    expect(Math.max(...count.values())).toBeLessThanOrEqual(MAX_REPEAT);
  });
  it('«Series en progreso» y «Pendientes» respetan el estado del perfil', () => {
    const p = [pr('ac0', 1), pr('ac1', 1), pr('ac2', 1), pr('ac3', 1), pr('ac4', 1)];
    const rows = buildHomeRows(lib, { favorites: new Set(), activity: act(lib, p) });
    expect(rows.find((r) => r.key === 'in-progress')?.series.map((s) => s.id).sort()).toEqual(['ac0', 'ac1', 'ac2', 'ac3', 'ac4']);
    expect(buildHomeRows(lib, { favorites: new Set(), activity: act(lib) }).some((r) => r.key === 'unstarted')).toBe(false);
    expect(rows.find((r) => r.key === 'unstarted')?.series.some((s) => s.id === 'ac0')).toBe(false);
  });
  it('una fila por tipo solo si el tipo no es toda la biblioteca', () => {
    const all = Array.from({ length: 6 }, (_, i) => mk(`x${i}`, ['Acción'], { contentType: 'anime' }));
    expect(buildHomeRows(all, { favorites: new Set(), activity: act(all) }).some((r) => r.key === 'type-anime')).toBe(false);
    expect(buildHomeRows(lib, { favorites: new Set(), activity: act(lib) }).some((r) => r.key === 'type-anime')).toBe(true);
  });
  it('recomendadas solo con historial y con motivo', () => {
    const none = buildHomeRows(lib, { favorites: new Set(), activity: act(lib) });
    expect(none.some((r) => r.key === 'recommended')).toBe(false);
    const withHist = buildHomeRows(lib, { favorites: new Set(['ac0']), activity: act(lib) });
    const rec = withHist.find((r) => r.key === 'recommended');
    expect(rec?.reasons?.get(rec.series[0]!.id)).toMatch(/Similar a tus favoritos/);
  });
});
