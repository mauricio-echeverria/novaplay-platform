import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, activityBySeries, applyFilters, advancedCount, buildFacets, canonicalGenre, contentType, filtersFromParams, filtersToParams } from '../src/lib/discovery';
import type { ProgressEntry } from '../src/state/progress';
import type { SeriesDto } from '../src/types/api';

const mk = (id: string, o: Partial<SeriesDto> = {}): SeriesDto => ({ id, name: id, genres: [], seasonCount: 1, episodeCount: 10, addedAt: 1000, posterUrl: null, backdropUrl: null, logoUrl: null, hasCustomPoster: false, hasCustomBackdrop: false, artworkSource: 'none', ...o });
const pr = (seriesId: string, n: number, o: Partial<ProgressEntry> = {}): ProgressEntry => ({ episodeId: `${seriesId}-${n}`, seriesId, seriesName: seriesId, season: 1, number: n, title: '', position: 100, duration: 1000, updatedAt: 5, completed: false, ...o });
const lib = [
  mk('Alpha', { language: 'ja', contentType: 'anime', resolutions: { '1080p': 5 }, genres: ['Acción', 'fantasia'], year: 2011, episodeCount: 5, addedAt: 10 }),
  mk('Beta', { language: 'en', contentType: 'tv', resolutions: { '480p': 30, '720p': 10 }, genres: ['Drama', 'Ciencia ficción'], year: 2005, episodeCount: 40, addedAt: 20 }),
  mk('Gamma', { language: 'ja', contentType: 'anime', resolutions: { '720p': 12, unknown: 1 }, genres: ['Comedia', 'SciFi'], year: 2019, episodeCount: 12, addedAt: 30 }),
];
const ctx = (progress: Record<string, ProgressEntry> = {}, fav: string[] = []) => ({ favorites: new Set(fav), activity: activityBySeries(lib, progress), now: 40 });

describe('descubrimiento', () => {
  it('normaliza géneros (tildes, mayúsculas, idiomas, sinónimos)', () => {
    expect(canonicalGenre('fantasia')).toBe('Fantasía');
    expect(canonicalGenre('SciFi')).toBe('Ciencia ficción');
    expect(canonicalGenre('action')).toBe('Acción');
    expect(canonicalGenre('Ecchi')).toBe('Ecchi');
  });
  it('tipo de contenido distinto del género', () => {
    expect(contentType(lib[0]!)).toBe('anime');
    expect(contentType(lib[1]!)).toBe('tv');
    expect(contentType(mk('x'))).toBeNull();
  });
  it('el idioma japonés NO implica anime: sin contentType verificado no se clasifica', () => {
    expect(contentType(mk('jp-live', { language: 'ja' }))).toBeNull();
    expect(contentType(mk('jp-live', { language: 'ja', contentType: 'unknown' }))).toBeNull();
    expect(contentType(mk('wa', { contentType: 'western-animation' }))).toBe('western-animation');
  });
  it('filtro por resolución: una serie mixta aparece en cada resolución que tiene', () => {
    expect(applyFilters(lib, { ...EMPTY_FILTERS, resolution: '720p' }, ctx()).map((s) => s.id)).toEqual(['Beta', 'Gamma']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, resolution: '480p' }, ctx()).map((s) => s.id)).toEqual(['Beta']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, resolution: 'unknown' }, ctx()).map((s) => s.id)).toEqual(['Gamma']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, resolution: '4K' }, ctx())).toEqual([]);
    expect(buildFacets(lib).resolutions).toEqual([{ key: '480p', count: 1 }, { key: '720p', count: 2 }, { key: '1080p', count: 1 }, { key: 'unknown', count: 1 }]);
    expect(filtersFromParams(filtersToParams({ ...EMPTY_FILTERS, resolution: '1080p' })).resolution).toBe('1080p');
  });
  it('facetas dinámicas: solo con contenido y sin duplicar sinónimos', () => {
    const f = buildFacets(lib);
    expect(f.genres.find((g) => g.name === 'Ciencia ficción')?.count).toBe(2);
    expect(f.genres.some((g) => g.count === 0)).toBe(false);
    expect(f.decades.map((d) => d.decade)).toEqual([2010, 2000]);
    expect(f.types.map((t) => t.key).sort()).toEqual(['anime', 'tv']);
  });
  it('filtros combinados (tipo + género + década)', () => {
    expect(applyFilters(lib, { ...EMPTY_FILTERS, type: 'anime', genres: ['Ciencia ficción'] }, ctx()).map((s) => s.id)).toEqual(['Gamma']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, type: 'anime', decade: 2010 }, ctx()).map((s) => s.id)).toEqual(['Alpha', 'Gamma']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, type: 'tv', decade: 2010 }, ctx())).toEqual([]);
  });
  it('estados personales por perfil y favoritas', () => {
    const progress = { a1: pr('Alpha', 1, { completed: true }), a2: pr('Alpha', 2, { completed: true }), a3: pr('Alpha', 3, { completed: true }), a4: pr('Alpha', 4, { completed: true }), a5: pr('Alpha', 5, { completed: true }), b1: pr('Beta', 1, { updatedAt: 9 }) };
    const c = ctx(progress, ['Gamma']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, watch: 'completed' }, c).map((s) => s.id)).toEqual(['Alpha']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, watch: 'in-progress' }, c).map((s) => s.id)).toEqual(['Beta']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, watch: 'unstarted' }, c).map((s) => s.id)).toEqual(['Gamma']);
    expect(applyFilters(lib, { ...EMPTY_FILTERS, favorites: true }, c).map((s) => s.id)).toEqual(['Gamma']);
  });
  it('ordenamientos', () => {
    const ids = (sort: Parameters<typeof applyFilters>[1]['sort'], c = ctx()) => applyFilters(lib, { ...EMPTY_FILTERS, sort }, c).map((s) => s.id);
    expect(ids('za')).toEqual(['Gamma', 'Beta', 'Alpha']);
    expect(ids('year')).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect(ids('episodes')).toEqual(['Beta', 'Gamma', 'Alpha']);
    expect(ids('recent')).toEqual(['Gamma', 'Beta', 'Alpha']);
    expect(ids('played', ctx({ b: pr('Beta', 1, { updatedAt: 9 }), g: pr('Gamma', 1, { updatedAt: 99 }) }))).toEqual(['Gamma', 'Beta', 'Alpha']);
  });
  it('recientes usa la fecha de incorporación (addedAt), con ventana de 30 días', () => {
    const old = mk('Vieja', { addedAt: 0 });
    const day = 24 * 3600 * 1000;
    expect(applyFilters([old, mk('Nueva', { addedAt: 31 * day })], { ...EMPTY_FILTERS, recent: true }, { favorites: new Set(), activity: new Map(), now: 40 * day }).map((s) => s.id)).toEqual(['Nueva']);
  });
  it('los filtros viajan en la URL y regresan idénticos', () => {
    const f = { ...EMPTY_FILTERS, type: 'anime' as const, genres: ['Acción', 'Fantasía'], decade: 2010, watch: 'in-progress' as const, favorites: true, sort: 'year' as const };
    expect(filtersFromParams(filtersToParams(f))).toEqual(f);
    expect(filtersFromParams(new URLSearchParams('tipo=zzz&orden=nope&decada=x'))).toEqual(EMPTY_FILTERS);
  });
  it('el progreso de un perfil no aparece en otro (mapas independientes)', () => {
    const a = activityBySeries(lib, { x: pr('Alpha', 1, { completed: true }) });
    const b = activityBySeries(lib, {});
    expect(a.get('Alpha')!.watched).toBe(1);
    expect(b.get('Alpha')!.state).toBe('unstarted');
  });
  it('filtro por año exacto, URL y contador de filtros avanzados', () => {
    expect(applyFilters(lib, { ...EMPTY_FILTERS, year: 2005 }, ctx()).map((s) => s.id)).toEqual(['Beta']);
    expect(buildFacets(lib).years.map((y) => y.year)).toEqual([2019, 2011, 2005]);
    expect(filtersFromParams(filtersToParams({ ...EMPTY_FILTERS, year: 2011 })).year).toBe(2011);
    expect(advancedCount(EMPTY_FILTERS)).toBe(0);
    expect(advancedCount({ ...EMPTY_FILTERS, type: 'anime', favorites: true, year: 2011, genres: ['Acción'], sort: 'za' })).toBe(3); // géneros y orden no cuentan
  });
});
