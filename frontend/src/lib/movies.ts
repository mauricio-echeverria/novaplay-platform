import type { MovieDto, SeriesDto } from '../types/api';
import { formatDuration } from './format';
import type { Discoverable } from './discovery';

/** Vista de una película con la forma que esperan las tarjetas/filtros del catálogo (reutiliza Artwork, filtros y orden). */
export type MovieView = Discoverable & { isMovie: true; mediaId: string };
export function movieAsSeries(m: MovieDto): MovieView {
  const s: SeriesDto = {
    id: m.id, name: m.title, description: m.description, year: m.year, genres: m.genres, originalTitle: m.originalTitle, alternativeTitles: m.alternativeTitles,
    language: m.language, studio: m.studio, contentRating: m.contentRating, contentType: m.contentType,
    resolutions: m.available ? { [m.resolution]: 1 } : {}, seasonCount: 0, episodeCount: 1, availableEpisodeCount: m.available ? 1 : 0, addedAt: m.addedAt,
    posterUrl: m.posterUrl, backdropUrl: m.backdropUrl, logoUrl: m.logoUrl ?? null, hasCustomPoster: m.hasCustomPoster, hasCustomBackdrop: m.hasCustomBackdrop, artworkSource: m.artworkSource,
  };
  return { ...s, durationSeconds: m.durationSeconds, isMovie: true, mediaId: m.mediaId };
}

/** «1 h 57 min» · año · resolución (solo datos reales). */
const movieFacts = (m: MovieDto): string[] =>
  [m.year ? String(m.year) : null, formatDuration(m.durationSeconds), ...m.genres.slice(0, 3)].filter(Boolean) as string[];

export const movieHaystack = (m: MovieDto): string => [m.title, m.originalTitle, ...(m.alternativeTitles ?? []), m.director, m.studio, m.year, ...m.genres].filter(Boolean).join(' ');
