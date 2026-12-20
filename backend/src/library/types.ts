/**
 * Contrato público de la API (DTOs). Nunca contiene rutas absolutas del sistema de archivos.
 * Mantener sincronizado con frontend/src/types/api.ts.
 */
export type SeriesType = 'series' | 'movie' | 'ova' | 'special';
/** Clasificación de contenido para descubrimiento (distinta del formato `type`). Solo con evidencia; ausente = desconocido. */
export type ContentType = 'anime' | 'tv' | 'western-animation' | 'live-action' | 'unknown';
export const CONTENT_TYPES: readonly ContentType[] = ['anime', 'tv', 'western-animation', 'live-action', 'unknown'];
export type SeriesStatus = 'finished' | 'ongoing';

/** Contenido de metadata.json (todo opcional; lo desconocido se omite, nunca se inventa). */
export interface SeriesMetadata {
  title?: string;
  description?: string;
  year?: number;
  genres?: string[];
  originalTitle?: string;
  alternativeTitles?: string[];
  /** Idioma original (código ISO 639-1, p. ej. "ja"). */
  language?: string;
  studio?: string;
  contentRating?: string;
  /** Cine: dirección, país de origen y fecha de estreno (YYYY-MM-DD). Solo con fuente fiable; nunca se deducen. */
  director?: string;
  country?: string;
  releaseDate?: string;
  /** Título corto opcional SOLO para la imagen generada (carátulas); el título completo sigue siendo `title`. */
  artworkTitle?: string;
  type?: SeriesType;
  contentType?: ContentType;
  status?: SeriesStatus;
  /** Referencias consultadas al redactar los metadatos (solo documentación local; HomeFlix nunca las visita). */
  sources?: string[];
}

/** Procedencia del título de un episodio (se muestra solo en documentación local, no es un dato de la ficha). */
export type EpisodeTitleOrigin = 'latam' | 'spain' | 'original' | 'translation';

/** Metadatos de UN episodio (episodes.json). Todo opcional; lo desconocido se omite, nunca se inventa. */
export interface EpisodeMetadata {
  title?: string;
  originalTitle?: string;
  description?: string;
  /** Fecha de estreno verificada, formato YYYY-MM-DD. */
  airDate?: string;
  /** latam/spain = título oficial de esa región; original = título original conservado; translation = traducción propia. */
  titleOrigin?: EpisodeTitleOrigin;
  /** Versión aprobada cuando hay varias del mismo episodio: nombre de archivo o ruta relativa. Manda sobre cualquier otra regla. */
  preferredFile?: string;
}

/** Contenido de episodes.json de una serie: clave estable "S01E01" (temporada + número), nunca el título. */
interface EpisodesMetadataFile {
  episodes: Record<string, EpisodeMetadata>;
  /** Referencias consultadas (solo documentación local; NovaPlay nunca las visita). */
  sources?: string[];
}

export interface MediaTrackDto {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number | null;
}

/** Información técnica obtenida con FFprobe. null en el episodio mientras no se haya analizado. */
export interface MediaInfoDto {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
  bitrate: number | null;
  audioTracks: MediaTrackDto[];
  subtitleTracks: MediaTrackDto[];
  /** Aviso si los códecs suelen fallar en navegadores/TV (p. ej. HEVC, AC3, DTS); null si todo parece compatible. */
  playbackWarning: string | null;
}

export interface EpisodeDto {
  /** true si es el medio de una película (el reproductor no muestra temporada/episodio ni «siguiente»). */
  movie?: true;
  id: string;
  seriesId: string;
  seriesName: string;
  year?: number;
  season: number;
  number: number;
  /** Título para mostrar: el verificado de episodes.json, el del nombre de archivo o «Episodio N». */
  title: string;
  /** true si `title` es un título real (de episodes.json o del nombre de archivo), no el genérico «Episodio N». */
  hasTitle: boolean;
  originalTitle?: string;
  /** Sinopsis individual del episodio (episodes.json). */
  description?: string;
  /** Fecha de estreno verificada (YYYY-MM-DD). */
  airDate?: string;
  fileName: string;
  extension: string;
  mimeType: string;
  /** true si el formato suele reproducirse de forma nativa en navegadores / Smart TV. */
  playable: boolean;
  /** false si el archivo está vacío (0 bytes): no se puede reproducir hasta recuperarlo. */
  available: boolean;
  sizeBytes: number;
  streamUrl: string;
  /** Miniatura 16:9 extraída del propio vídeo; null hasta que se genere. */
  thumbnailUrl: string | null;
  media: MediaInfoDto | null;
  previousEpisodeId: string | null;
  nextEpisodeId: string | null;
}

export interface SeasonDto {
  id: string;
  seriesId: string;
  number: number;
  name: string;
  episodeCount: number;
  posterUrl: string | null;
}

export interface SeriesDto {
  id: string;
  name: string;
  description?: string;
  year?: number;
  genres: string[];
  originalTitle?: string;
  alternativeTitles?: string[];
  language?: string;
  studio?: string;
  contentRating?: string;
  artworkTitle?: string;
  contentType?: ContentType;
  /** Episodios disponibles por resolución real (FFprobe); `unknown` = sin analizar. */
  resolutions: Partial<Record<'480p' | '720p' | '1080p' | '1440p' | '4K' | 'unknown', number>>;
  status?: SeriesStatus;
  seasonCount: number;
  episodeCount: number;
  /** Episodios con archivo reproducible (excluye archivos vacíos). Es el denominador del progreso. */
  availableEpisodeCount: number;
  /** epoch ms: cuándo apareció la serie en la biblioteca (para "agregadas recientemente"). */
  addedAt: number;
  posterUrl: string | null;
  backdropUrl: string | null;
  logoUrl: string | null;
  /** true si el poster/backdrop proviene de un archivo del usuario en la carpeta de la serie. */
  hasCustomPoster: boolean;
  hasCustomBackdrop: boolean;
  /** Origen del poster: archivo local, carátula generada por HomeFlix o ninguno. */
  artworkSource: 'local' | 'generated' | 'tmdb' | 'none';
}

/** Película: entidad independiente (no es una serie de un episodio). `mediaId` es el ID reproducible (/api/stream, progreso, historial). */
export interface MovieDto {
  id: string;
  /** ID del medio: el mismo que usan /api/stream/:id, /api/episodes/:id (compatibilidad con el motor de reproducción) y el progreso. */
  mediaId: string;
  title: string;
  originalTitle?: string;
  alternativeTitles?: string[];
  year?: number;
  description?: string;
  genres: string[];
  director?: string;
  studio?: string;
  country?: string;
  language?: string;
  contentRating?: string;
  releaseDate?: string;
  contentType?: ContentType;
  /** Duración en segundos (FFprobe); null si aún no se analizó. */
  durationSeconds: number | null;
  resolution: '480p' | '720p' | '1080p' | '1440p' | '4K' | 'unknown';
  sizeBytes: number;
  available: boolean;
  playable: boolean;
  fileName: string;
  addedAt: number;
  media: EpisodeDto['media'];
  posterUrl: string | null;
  backdropUrl: string | null;
  logoUrl?: string | null;
  thumbnailUrl: string | null;
  hasCustomPoster: boolean;
  hasCustomBackdrop: boolean;
  artworkSource: 'local' | 'generated' | 'tmdb' | 'none';
  /** Versiones/archivos extra de la misma película que se conservan pero no se listan. */
  alternateCount: number;
}

export interface SeasonWithEpisodesDto extends SeasonDto {
  episodes: EpisodeDto[];
}

export interface SeriesDetailDto extends SeriesDto {
  seasons: SeasonWithEpisodesDto[];
}

export interface LibraryStats {
  movieCount: number;
  seriesCount: number;
  episodeCount: number;
  /** epoch ms del último escaneo completado (null si aún no hubo). */
  lastScanAt: number | null;
  /** Ruta de ayuda para el usuario, relativa al proyecto cuando es posible. */
  mediaRootHint: string;
  /** Trabajos multimedia (FFprobe/miniaturas/artwork) pendientes en segundo plano. */
  pendingJobs: number;
  /** false si no se encontró FFmpeg/FFprobe: no habrá miniaturas ni metadatos técnicos. */
  ffmpegAvailable: boolean;
  /** Incidencias detectadas al escanear (duplicados, conflictos de temporada, imágenes rechazadas…). */
  issueCount: number;
}

export interface LibraryIssue {
  severity: 'warning' | 'info';
  kind: 'movie-extra' | 'season-mismatch' | 'duplicate-episode' | 'no-episode-number' | 'pending-classification' | 'artwork-rejected';
  series: string;
  /** Ruta RELATIVA a la carpeta de la serie. */
  file?: string;
  message: string;
}

/** Resultado de buscar en títulos de episodios (búsqueda local, sin servicios externos). */
export interface EpisodeSearchHit {
  episodeId: string;
  seriesId: string;
  seriesName: string;
  season: number;
  number: number;
  title: string;
  description?: string;
  thumbnailUrl: string | null;
}

export interface RefreshChanges {
  seriesAdded: string[];
  seriesRemoved: string[];
  episodesAdded: number;
  episodesRemoved: number;
}
