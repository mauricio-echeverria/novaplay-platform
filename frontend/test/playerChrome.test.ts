import { describe, expect, it } from 'vitest';
import { HIDE_AFTER_MS, canAutoHide, hasEpisodeNav, nextAfterEnd, playerHeader } from '../src/lib/playerChrome';
import type { EpisodeDto } from '../src/types/api';

const base = { id: 'a', seriesId: 's', seriesName: 'Dragon Ball', season: 1, number: 3, title: 'El torneo', hasTitle: true, description: 'SINOPSIS LARGA', fileName: 'f', extension: '.mkv', mimeType: 'v', playable: true, available: true, sizeBytes: 1, streamUrl: '', thumbnailUrl: null, media: null, previousEpisodeId: 'p', nextEpisodeId: 'n' } as EpisodeDto;
const movie = { ...base, movie: true, seriesName: 'Summer Wars', title: 'Summer Wars', year: 2009, previousEpisodeId: null, nextEpisodeId: null, media: { durationSeconds: 6840 } } as EpisodeDto;

describe('reproductor: película vs serie', () => {
  it('película: etiqueta PELÍCULA, título, año y duración; sin temporada/episodio ni sinopsis', () => {
    const h = playerHeader(movie);
    expect(h).toEqual({ eyebrow: 'PELÍCULA', title: 'Summer Wars', meta: '2009 · 1:54:00' });
    expect(JSON.stringify(h)).not.toMatch(/SINOPSIS|T1|E\d/);
  });
  it('película sin año ni duración: sin meta', () => {
    expect(playerHeader({ ...movie, year: undefined, media: null }).meta).toBeNull();
  });
  it('serie: nombre, temporada/episodio y título; sin sinopsis', () => {
    const h = playerHeader(base);
    expect(h).toEqual({ eyebrow: 'Dragon Ball', title: 'T1 · E3 · El torneo', meta: null });
    expect(JSON.stringify(h)).not.toContain('SINOPSIS');
  });
  it('navegación entre episodios solo en series', () => {
    expect(hasEpisodeNav(movie)).toBe(false);
    expect(hasEpisodeNav(base)).toBe(true);
  });
  it('autoplay del siguiente: nunca en películas; en series respeta la preferencia', () => {
    expect(nextAfterEnd({ ...movie, nextEpisodeId: 'x' }, true)).toBeNull();
    expect(nextAfterEnd(base, undefined)).toBe('n');
    expect(nextAfterEnd(base, true)).toBe('n');
    expect(nextAfterEnd(base, false)).toBeNull();
    expect(nextAfterEnd({ ...base, nextEpisodeId: null }, true)).toBeNull();
  });
  it('ocultamiento: 3 s y solo reproduciendo sin buffering ni menú', () => {
    expect(HIDE_AFTER_MS).toBe(3000);
    expect(canAutoHide({ playing: true, buffering: false, menuOpen: false })).toBe(true);
    expect(canAutoHide({ playing: false, buffering: false, menuOpen: false })).toBe(false);
    expect(canAutoHide({ playing: true, buffering: true, menuOpen: false })).toBe(false);
    expect(canAutoHide({ playing: true, buffering: false, menuOpen: true })).toBe(false);
  });
});
