/**
 * Contrato de la API REST de HomeFlix (espejo de backend/src/library/types.ts).
 * Es la única superficie que necesita cualquier cliente (web hoy, Android TV mañana).
 */
interface MediaTrackDto {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number | null;
}

/** Información técnica obtenida con FFprobe. null en el episodio mientras no se haya analizado. */
interface MediaInfoDto {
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
  /** true si es el medio de una película. */
  movie?: true;
  id: string;
  seriesId: string;
  seriesName: string;
  season: number;
  number: number;
  /** Título para mostrar: el verificado de episodes.json, el del nombre de archivo o «Episodio N». */
  title: string;
  /** true si `title` es un título real y no el genérico «Episodio N». */
  hasTitle: boolean;
  originalTitle?: string;
  /** Año (solo películas). */
  year?: number;
  /** Sinopsis individual del episodio. */
  description?: string;
  /** Fecha de estreno verificada (YYYY-MM-DD). */
  airDate?: string;
  fileName: string;
  extension: string;
  mimeType: string;
  /** true si el formato suele reproducirse de forma nativa en navegadores / Smart TV. */
  playable: boolean;
  /** false = archivo vacío (0 bytes): contenido no disponible hasta recuperarlo. */
  available: boolean;
  sizeBytes: number;
  streamUrl: string;
  /** Miniatura 16:9 extraída del propio vídeo; null hasta que se genere. */
  thumbnailUrl: string | null;
  media: MediaInfoDto | null;
  previousEpisodeId: string | null;
  nextEpisodeId: string | null;
}

interface SeasonDto {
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
  /** Idioma original (ISO 639-1). */
  language?: string;
  studio?: string;
  contentRating?: string;
  /** Clasificación verificada en metadata.json; ausente = desconocido. */
  contentType?: 'anime' | 'tv' | 'western-animation' | 'live-action' | 'unknown';
  /** Episodios disponibles por resolución real (FFprobe). */
  resolutions?: Partial<Record<'480p' | '720p' | '1080p' | '1440p' | '4K' | 'unknown', number>>;
  status?: 'finished' | 'ongoing';
  seasonCount: number;
  episodeCount: number;
  /** Episodios reproducibles (sin archivos vacíos): denominador del progreso. Ausente en servidores antiguos. */
  availableEpisodeCount?: number;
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

export interface SeasonWithEpisodesDto extends SeasonDto {
  episodes: EpisodeDto[];
}

export interface SeriesDetailDto extends SeriesDto {
  seasons: SeasonWithEpisodesDto[];
}

export interface LibraryStats {
  movieCount?: number;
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

interface LibraryIssue {
  severity: 'warning' | 'info';
  kind: 'season-mismatch' | 'duplicate-episode' | 'no-episode-number' | 'artwork-rejected';
  series: string;
  /** Ruta RELATIVA a la carpeta de la serie. */
  file?: string;
  message: string;
}

export interface RefreshChanges {
  seriesAdded: string[];
  seriesRemoved: string[];
  episodesAdded: number;
  episodesRemoved: number;
}

/** Resultado de buscar en títulos de episodios (búsqueda local en el servidor). */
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

/** Película: entidad independiente. `mediaId` es el ID reproducible (/watch/:mediaId, /api/stream, progreso). */
export interface MovieDto {
  id: string;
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
  contentType?: SeriesDto['contentType'];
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
  alternateCount: number;
}
