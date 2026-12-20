import { describe, expect, it } from 'vitest';
import { episodeState, filterEpisodes, matchesText, nextPending, seasonProgress } from '../src/lib/episodeView';
import type { ProgressEntry } from '../src/state/progress';
import type { EpisodeDto } from '../src/types/api';

const ep = (n: number, o: Partial<EpisodeDto> = {}): EpisodeDto => ({ id: `e${n}`, seriesId: 's', seriesName: 'S', season: 1, number: n, title: `Capítulo ${n}`, hasTitle: true, fileName: '', extension: 'mp4', mimeType: '', playable: true, available: true, sizeBytes: 1, streamUrl: '', thumbnailUrl: null, media: null, previousEpisodeId: null, nextEpisodeId: null, ...o });
const pe = (n: number, o: Partial<ProgressEntry> = {}): ProgressEntry => ({ episodeId: `e${n}`, seriesId: 's', seriesName: 'S', season: 1, number: n, title: '', position: 300, duration: 1000, updatedAt: 1, completed: false, ...o });
const eps = [ep(1), ep(2), ep(3, { title: 'Ox-Satán en la montaña', description: 'Goku viaja' }), ep(4, { available: false }), ep(5, { hasTitle: false, title: 'Episodio 5' })];
const progress = { e1: pe(1, { completed: true }), e2: pe(2) /* en progreso */ };

describe('vista de episodios', () => {
  it('estados: visto / en progreso / no visto / no disponible', () => {
    expect(eps.map((e) => episodeState(e, progress))).toEqual(['watched', 'in-progress', 'unseen', 'unavailable', 'unseen']);
  });
  it('progreso por temporada ignora los archivos vacíos', () => {
    expect(seasonProgress(eps, progress)).toEqual({ total: 5, available: 4, watched: 1, inProgress: 1, pending: 3, unavailable: 1, pct: 25 });
  });
  it('el siguiente pendiente es el primero no visto, no el siguiente al último reproducido', () => {
    expect(nextPending(eps, progress)?.id).toBe('e2');
    expect(nextPending(eps, { ...progress, e2: pe(2, { completed: true }) })?.id).toBe('e3');
    expect(nextPending([ep(1)], { e1: pe(1, { completed: true }) })).toBeUndefined();
  });
  it('búsqueda por número, código SxxEyy, título sin tildes y sinopsis', () => {
    expect(matchesText(eps[2]!, '3')).toBe(true);
    expect(matchesText(eps[2]!, 'e3')).toBe(true);
    expect(matchesText(eps[2]!, 's1e3')).toBe(true);
    expect(matchesText(eps[2]!, '1x03')).toBe(true);
    expect(matchesText(eps[2]!, 's2e3')).toBe(false);
    expect(matchesText(eps[2]!, 'satan')).toBe(true);
    expect(matchesText(eps[2]!, 'GOKU')).toBe(true);
    expect(matchesText(eps[2]!, 'xyz')).toBe(false);
  });
  it('filtros: vistos, pendientes, en progreso, sin título (combinables con texto)', () => {
    const ids = (f: Parameters<typeof filterEpisodes>[1]) => filterEpisodes(eps, f, progress).map((e) => e.id);
    expect(ids({ text: '', filter: 'watched' })).toEqual(['e1']);
    expect(ids({ text: '', filter: 'pending' })).toEqual(['e2', 'e3', 'e5']);
    expect(ids({ text: '', filter: 'in-progress' })).toEqual(['e2']);
    expect(ids({ text: '', filter: 'untitled' })).toEqual(['e5']);
    expect(ids({ text: 'e5', filter: 'pending' })).toEqual(['e5']);
  });
});
