import { describe, expect, it } from 'vitest';
import { parseEpisodeQuery } from '../src/library/search.js';

describe('consulta de búsqueda', () => {
  it('texto normal', () => expect(parseEpisodeQuery('El Poder Interior')).toEqual({ kind: 'text', needle: 'el poder interior' }));
  it('S01E07 y 1x07, con o sin serie', () => {
    expect(parseEpisodeQuery('S01E07')).toEqual({ kind: 'episode', series: '', season: 1, number: 7 });
    expect(parseEpisodeQuery('1x07')).toEqual({ kind: 'episode', series: '', season: 1, number: 7 });
    expect(parseEpisodeQuery('Dragon Ball s2e15')).toEqual({ kind: 'episode', series: 'dragon ball', season: 2, number: 15 });
  });
  it('serie + número de episodio', () => {
    expect(parseEpisodeQuery('hunter 7')).toEqual({ kind: 'episode', series: 'hunter', season: null, number: 7 });
    expect(parseEpisodeQuery('Hunter × Hunter episodio 12')).toMatchObject({ number: 12 });
    expect(parseEpisodeQuery('hunter e7')).toMatchObject({ kind: 'episode', number: 7 });
  });
  it('serie + temporada', () => {
    expect(parseEpisodeQuery('solo leveling temporada 2')).toEqual({ kind: 'season', series: 'solo leveling', season: 2 });
    expect(parseEpisodeQuery('jackie chan t3')).toEqual({ kind: 'season', series: 'jackie chan', season: 3 });
  });
  it('un título con número final no rompe: se interpreta como episodio solo si la serie coincide (lo decide el servicio)', () => {
    expect(parseEpisodeQuery('Zoids 2')).toMatchObject({ kind: 'episode', series: 'zoids', number: 2 });
  });
});
