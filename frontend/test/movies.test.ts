import { describe, expect, it } from 'vitest';
import { activityBySeries, applyFilters, buildFacets, durationBucket, EMPTY_FILTERS, filtersFromParams, filtersToParams, hasActiveFilters } from '../src/lib/discovery';
import { movieAsSeries } from '../src/lib/movies';
import { continueWatching, type ProgressEntry } from '../src/state/progress';
import type { MovieDto } from '../src/types/api';

const movie = (o: Partial<MovieDto>): MovieDto => ({
  id: 'aaaaaaaaaaaa', mediaId: 'bbbbbbbbbbbb', title: 'Peli', genres: ['Drama'], durationSeconds: 6000, resolution: '720p', sizeBytes: 1, available: true, playable: true, fileName: 'movie.mp4',
  addedAt: 1, media: null, posterUrl: null, backdropUrl: null, thumbnailUrl: null, hasCustomPoster: false, hasCustomBackdrop: false, artworkSource: 'generated', alternateCount: 0, ...o,
});
const view = (o: Partial<MovieDto>) => movieAsSeries(movie(o));
const ctx = { favorites: new Set<string>(), activity: new Map() };

describe('películas en el catálogo', () => {
  it('una película no es una serie: 1 medio, sin temporadas, con duración y resolución real', () => {
    const v = view({});
    expect(v).toMatchObject({ isMovie: true, seasonCount: 0, episodeCount: 1, availableEpisodeCount: 1, durationSeconds: 6000, resolutions: { '720p': 1 } });
    expect(view({ available: false }).availableEpisodeCount).toBe(0);
  });

  it('cubos de duración y filtro por duración', () => {
    expect(durationBucket(5000)).toBe('short');
    expect(durationBucket(6000)).toBe('medium');
    expect(durationBucket(8000)).toBe('long');
    expect(durationBucket(null)).toBeNull();
    const items = [view({ id: 'a1a1a1a1a1a1', durationSeconds: 5000 }), view({ id: 'b2b2b2b2b2b2', durationSeconds: 8000 })];
    expect(applyFilters(items, { ...EMPTY_FILTERS, duration: 'long' }, ctx).map((m) => m.id)).toEqual(['b2b2b2b2b2b2']);
    expect(buildFacets(items).durations.map((d) => d.key)).toEqual(['short', 'long']);
  });

  it('animación / acción real salen del contentType verificado, nunca del idioma', () => {
    const items = [view({ id: 'a1a1a1a1a1a1', contentType: 'anime', language: 'ja' }), view({ id: 'b2b2b2b2b2b2', contentType: 'live-action', language: 'ja' }), view({ id: 'c3c3c3c3c3c3', language: 'ja' })];
    expect(buildFacets(items).types.map((t) => t.key).sort()).toEqual(['anime', 'live-action']);
    expect(applyFilters(items, { ...EMPTY_FILTERS, type: 'live-action' }, ctx).map((m) => m.id)).toEqual(['b2b2b2b2b2b2']);
  });

  it('filtros y orden en la URL (ida y vuelta) incluida la duración', () => {
    const f = { ...EMPTY_FILTERS, duration: 'medium' as const, sort: 'duration' as const, decade: 2010, genres: ['Drama'] };
    const back = filtersFromParams(filtersToParams(f));
    expect(back).toEqual(f);
    expect(hasActiveFilters(back)).toBe(true);
    expect(filtersFromParams(new URLSearchParams('duracion=x')).duration).toBeNull();
  });

  it('estado de reproducción: sin comenzar / en progreso / vista según el progreso del medio', () => {
    const m = view({});
    const entry = (o: Partial<ProgressEntry>): ProgressEntry => ({ episodeId: 'bbbbbbbbbbbb', seriesId: m.id, seriesName: 'Peli', season: 1, number: 1, title: 'Peli', position: 0, duration: 6000, updatedAt: 1, completed: false, ...o });
    expect(activityBySeries([m], {}).get(m.id)!.state).toBe('unstarted');
    expect(activityBySeries([m], { x: entry({ position: 1200 }) }).get(m.id)!.state).toBe('in-progress');
    expect(activityBySeries([m], { x: entry({ completed: true, position: 6000 }) }).get(m.id)!.state).toBe('completed');
  });

  it('Continuar viendo mezcla series y películas, ordenado por actividad, y respeta hidden', () => {
    const e = (id: string, seriesId: string, updatedAt: number, o: Partial<ProgressEntry> = {}): ProgressEntry => ({ episodeId: id, seriesId, seriesName: id, season: 1, number: 1, title: id, position: 600, duration: 6000, updatedAt, completed: false, ...o });
    const map = { m: e('m', 'movie1', 30), s: e('s', 'serie1', 20), h: e('h', 'movie2', 40, { hidden: true }) };
    expect(continueWatching(map, new Set(['movie1', 'serie1', 'movie2'])).map((x) => x.episodeId)).toEqual(['m', 's']);
  });
});
