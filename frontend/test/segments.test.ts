import { describe, expect, it } from 'vitest';
import { activeSegment, autoSkipEnabled, countdownLeft, missingBetween, remainingText, skipDestination, upNextVisible } from '../src/lib/segments';

const intro = { kind: 'intro' as const, start: 35, end: 125 };
const credits = { kind: 'credits' as const, start: 1350, end: 1440 };

describe('Smart Skip · lógica del reproductor', () => {
  it('el botón aparece solo dentro del intervalo configurado', () => {
    expect(activeSegment([intro, credits], 10)).toBeNull();
    expect(activeSegment([intro, credits], 35)).toEqual(intro);
    expect(activeSegment([intro, credits], 100)).toEqual(intro);
    expect(activeSegment([intro, credits], 124)).toBeNull(); // último segundo: ya no se ofrece
    expect(activeSegment([intro, credits], 1400)).toEqual(credits);
  });
  it('omitir salta al fin del intervalo; en el final del episodio avisa para pasar al siguiente', () => {
    expect(skipDestination(intro, 1440)).toEqual({ to: 125, endsEpisode: false });
    expect(skipDestination(credits, 1440)).toEqual({ to: 1439.5, endsEpisode: true });
  });
  it('salto automático solo si el perfil lo activó para ese tipo', () => {
    expect(autoSkipEnabled('intro', { autoSkipIntro: true })).toBe(true);
    expect(autoSkipEnabled('credits', { autoSkipIntro: true })).toBe(false);
    expect(autoSkipEnabled('recap', undefined)).toBe(false);
  });
  it('tarjeta «A continuación»: nunca en películas ni sin siguiente; usa los créditos si existen', () => {
    const base = { hasNext: true, isMovie: false, duration: 1440, dismissed: false };
    expect(upNextVisible({ ...base, current: 100, credits: null })).toBe(false);
    expect(upNextVisible({ ...base, current: 1405, credits: null })).toBe(true);
    expect(upNextVisible({ ...base, current: 1349, credits })).toBe(false);
    expect(upNextVisible({ ...base, current: 1351, credits })).toBe(true);
    expect(upNextVisible({ ...base, current: 1405, credits: null, isMovie: true })).toBe(false);
    expect(upNextVisible({ ...base, current: 1405, credits: null, hasNext: false })).toBe(false);
    expect(upNextVisible({ ...base, current: 1405, credits: null, dismissed: true })).toBe(false);
  });
  it('cuenta atrás: respeta autoplay y cancelación', () => {
    const o = { autoplay: true as boolean | undefined, cancelled: false, seconds: 10, shownAt: 1000, now: 4000 };
    expect(countdownLeft(o)).toBe(7);
    expect(countdownLeft({ ...o, now: 20000 })).toBe(0);
    expect(countdownLeft({ ...o, autoplay: false })).toBeNull();
    expect(countdownLeft({ ...o, cancelled: true })).toBeNull();
    expect(countdownLeft({ ...o, shownAt: null })).toBeNull();
    expect(countdownLeft({ ...o, autoplay: undefined })).toBe(7); // sin preferencia = activado
  });
  it('avisa de episodios que faltan en la misma temporada, no al cambiar de temporada', () => {
    expect(missingBetween({ season: 1, number: 5 }, { season: 1, number: 6 })).toBeNull();
    expect(missingBetween({ season: 1, number: 5 }, { season: 1, number: 7 })).toMatch(/Falta el episodio 6/);
    expect(missingBetween({ season: 1, number: 5 }, { season: 1, number: 9 })).toMatch(/Faltan los episodios 6–8/);
    expect(missingBetween({ season: 1, number: 12 }, { season: 2, number: 1 })).toBeNull();
  });
  it('tiempo restante y hora de fin tienen en cuenta la velocidad', () => {
    const now = new Date(2026, 11, 19, 21, 0, 0);
    expect(remainingText(0, 1200, 1, now)).toEqual({ left: '20:00', endsAt: '21:20' });
    expect(remainingText(0, 1200, 2, now)).toEqual({ left: '10:00', endsAt: '21:10' });
    expect(remainingText(0, 0, 1, now)).toBeNull();
  });
});
