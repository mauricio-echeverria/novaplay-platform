import { formatTime } from './format';
import { hasRealTitle } from './seriesMeta';
import type { EpisodeDto } from '../types/api';

/** Segundos de inactividad tras los que se ocultan controles y encabezado durante la reproducción. */
export const HIDE_AFTER_MS = 3000;

export interface PlayerHeader {
  /** Etiqueta superior: «PELÍCULA» o el nombre de la serie. */
  eyebrow: string;
  /** Título de la película, o «T1 · E3 · Título» en series. */
  title: string;
  /** Año y duración (solo películas), discreto. */
  meta: string | null;
}

/** Encabezado del reproductor: nunca incluye la sinopsis. */
export function playerHeader(ep: EpisodeDto): PlayerHeader {
  if (ep.movie) {
    const dur = ep.media?.durationSeconds ? formatTime(ep.media.durationSeconds) : null;
    return { eyebrow: 'PELÍCULA', title: ep.title, meta: [ep.year, dur].filter(Boolean).join(' · ') || null };
  }
  const code = ep.season === 0 ? `Especial ${ep.number}` : `T${ep.season} · E${ep.number}`;
  return { eyebrow: ep.seriesName, title: hasRealTitle(ep.title, ep.number) ? `${code} · ${ep.title}` : code, meta: null };
}

/** Las películas no tienen navegación entre episodios. */
export const hasEpisodeNav = (ep: EpisodeDto) => !ep.movie;

/** Siguiente episodio al terminar: nunca en películas; en series, salvo que el perfil lo desactive. */
export function nextAfterEnd(ep: EpisodeDto, autoplayPref: boolean | undefined): string | null {
  return !ep.movie && ep.nextEpisodeId && autoplayPref !== false ? ep.nextEpisodeId : null;
}

/** Los controles solo pueden ocultarse reproduciendo, sin buffering ni menú abierto. */
export const canAutoHide = (s: { playing: boolean; buffering: boolean; menuOpen: boolean }) => s.playing && !s.buffering && !s.menuOpen;
