import type { EpisodeMetadata, SeriesMetadata } from '../types.js';

/**
 * Punto de extensión para metadatos de texto. Hoy solo existe LocalMetadataProvider (metadata.json).
 * Para TMDB: implementar esta interfaz (con caché en disco y degradación a local sin red).
 * Las carátulas se resuelven aparte, en library/artwork/.
 */
export interface MetadataProvider {
  readonly name: string;
  load(seriesDir: string, seriesName: string): Promise<SeriesMetadata>;
  /** Metadatos por episodio, indexados por "temporada:número" (p. ej. "1:5"). Vacío si no hay o son inválidos. */
  loadEpisodes(seriesDir: string): Promise<Map<string, EpisodeMetadata>>;
}

/** Clave interna de un episodio en los mapas de metadatos. */
export const episodeKey = (season: number, number: number) => `${season}:${number}`;
