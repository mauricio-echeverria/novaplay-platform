/**
 * Contrato del Control Center compartido entre backend y frontend (solo tipos: el frontend los importa con
 * `import type`, así que no entra nada de backend en su bundle). Sin rutas absolutas ni secretos.
 */

export type SessionState = 'browsing' | 'playing' | 'paused' | 'buffering' | 'idle' | 'disconnected';
export type DeviceKind = 'tv' | 'mobile' | 'tablet' | 'desktop' | 'unknown';

export interface SessionDto {
  id: string;
  deviceId: string;
  deviceName: string;
  customName: string | null;
  deviceType: DeviceKind;
  browser: string;
  os: string;
  ip: string;
  connectedAt: number;
  lastSeen: number;
  page: string;
  state: SessionState;
  playbackId: string | null;
  /** Perfil que la persona eligió en ese dispositivo (declarado, no autenticado: sin PIN cualquiera puede elegirlo). */
  profile: { id: string; name: string } | null;
}

export interface StreamDto {
  profile: { id: string; name: string } | null;
  playbackId: string;
  sessionId: string;
  deviceId: string;
  deviceName: string;
  deviceType: DeviceKind;
  ip: string;
  /** Qué se reproduce: serie (episodio) o película. */
  kind?: 'series' | 'movie';
  seriesId: string;
  seriesName: string;
  episodeId: string;
  season: number;
  number: number;
  episodeTitle: string;
  posterUrl: string | null;
  thumbnailUrl: string | null;
  state: SessionState;
  positionSeconds: number;
  durationSeconds: number | null;
  percent: number | null;
  startedAt: number;
  lastActivity: number;
  /** Tiempo realmente visto (sin pausas ni saltos). */
  watchedSeconds: number;
  bufferEvents: number;
  errors: number;
  /** Bytes entregados por /api/stream a esta reproducción. */
  bytes: number;
  /** ms desde la petición hasta el primer fotograma (medido por el reproductor); null = aún no medido. */
  startupMs: number | null;
  reconnects: number;
  /** Peticiones canceladas por el cliente (saltos, cierre): normales. */
  cancelledRequests: number;
  /** Velocidad HTTP observada en la última ventana (no es el bitrate del vídeo). */
  observedBps: number | null;
  /** Bitrate nominal del archivo (FFprobe). */
  nominalBitrate: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
  /** true solo si ya se sirvieron bytes del archivo original; HomeFlix aún no transcodifica. */
  directPlay: boolean | null;
  /** Modo del motor de reproducción (direct, remux, audio-transcode, video-transcode); null si se desconoce. */
  mode: string | null;
}

export interface SessionsSummary {
  devices: number;
  sessions: number;
  playing: number;
  paused: number;
  buffering: number;
  browsing: number;
  idle: number;
  attributableBps: number;
  peakConcurrentPlaybacks: number;
  concurrentPlaybacks: number;
}

export interface SessionsSnapshot {
  summary: SessionsSummary;
  sessions: SessionDto[];
  streams: StreamDto[];
}

/** Métrica no disponible: se muestra "N/D" con el motivo, nunca un valor inventado. */
type Maybe<T> = T | null;

export interface MetricsSample {
  ts: number;
  cpu: {
    totalPct: Maybe<number>;
    perCore: Maybe<number[]>;
    /** % de la capacidad total de la máquina usada por el proceso HomeFlix. */
    processPct: Maybe<number>;
    /** % de un solo núcleo (puede superar 100). */
    processCoreMultiple: Maybe<number>;
    load: [number, number, number];
  };
  memory: {
    totalBytes: number;
    availableBytes: Maybe<number>;
    usedBytes: number;
    usedPct: number;
    rss: number;
    heapUsed: number;
    heapTotal: number;
    external: number;
    swapTotalBytes: Maybe<number>;
    swapUsedBytes: Maybe<number>;
  };
  network: {
    inBps: Maybe<number>;
    outBps: Maybe<number>;
    /** Bytes por segundo enviados por /api/stream (tráfico atribuible a HomeFlix). */
    homeflixOutBps: number;
    ifaceInBytes: Maybe<number>;
    ifaceOutBytes: Maybe<number>;
    homeflixBytes: number;
  };
  eventLoop: { meanMs: number; p99Ms: number };
  playback: { active: number; sessions: number; devices: number };
}

export interface SystemInfo {
  hostname: string;
  platform: string;
  osRelease: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  nodeVersion: string;
  version: string;
  startedAt: number;
  uptimeSeconds: number;
  osUptimeSeconds: number;
  pid: number;
  interfaces: Array<{ name: string; address: string; mac?: string }>;
  battery: Maybe<{ percent: number; source: string; charging: boolean }>;
  /** Métricas que este equipo no puede entregar sin privilegios, con el motivo. */
  unavailable: Record<string, string>;
}

export interface StorageInfo {
  updatedAt: number;
  mediaVolume: Maybe<{ totalBytes: number; freeBytes: number; usedBytes: number }>;
  libraryBytes: number;
  /** Desglose de libraryBytes (series / películas). */
  seriesBytes?: number;
  moviesBytes?: number;
  dataBytes: number;
  postersBytes: number;
  backdropsBytes: number;
  thumbnailsBytes: number;
  cacheBytes: number;
  /** Variantes de reproducción adaptadas (data/playback-cache). Regenerable. */
  playbackCacheBytes: number;
  /** Copias de la base y de la aplicación (data/backups). */
  backupsBytes: number;
  databaseBytes: number;
  /** Archivos de vídeo de 0 bytes. */
  emptyFiles: number;
  /** Espacio liberable si se eliminaran los duplicados exactos del último análisis (null = aún no analizado). */
  duplicateReclaimableBytes: number | null;
  logsBytes: number;
  perSeries: Array<{ kind?: 'movie'; seriesId: string; name: string; bytes: number; episodes: number; seasons: Array<{ season: number; bytes: number; episodes: number }> }>;
}

export interface MetadataCoverage {
  totals: {
    series: number; seriesWithDescription: number; seriesWithGenres: number;
    episodes: number; episodesTitled: number; episodesDescribed: number;
  };
  /** Series con huecos, de menos a más completa; `titledPct`/`describedPct` en 0..100. */
  series: Array<{ id: string; name: string; episodes: number; hasDescription: boolean; hasGenres: boolean; titledPct: number; describedPct: number }>;
  /** Series con episodes.json presente pero ilegible o con entradas descartadas (aún no medido: N/D). */
  generatedAt: number;
}

interface MaintenanceResult {
  ok: true;
  removed?: number;
  bytes?: number;
  file?: string;
}

export type HistoryRange = '1h' | '6h' | '24h' | '7d' | '30d';

export interface HistoryPoint {
  t: number;
  cpu: Maybe<number>;
  cpuMax: Maybe<number>;
  procCpu: Maybe<number>;
  memPct: Maybe<number>;
  rss: Maybe<number>;
  netIn: Maybe<number>;
  netOut: Maybe<number>;
  hfOut: Maybe<number>;
  hfBytes: Maybe<number>;
  streams: Maybe<number>;
  sessions: Maybe<number>;
}

export interface HistoryResponse {
  range: HistoryRange;
  bucketSeconds: number;
  from: number;
  to: number;
  source: 'memory' | 'minute' | 'hour';
  points: HistoryPoint[];
}

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
export interface HealthCheckResult {
  id: string;
  name: string;
  status: HealthStatus;
  message: string;
  durationMs: number;
  checkedAt: number;
  details?: Record<string, string | number | boolean | null>;
}
export interface HealthReport {
  status: HealthStatus;
  checks: HealthCheckResult[];
}

export type JobState = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type JobType = 'scan' | 'probe' | 'thumbnail' | 'artwork' | 'artwork-regenerate' | 'artwork-candidates' | 'cleanup';

export interface JobDto {
  id: string;
  type: JobType;
  state: JobState;
  seriesId: string | null;
  seriesName: string | null;
  label: string;
  attempts: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  waitMs: number | null;
  runMs: number | null;
  progress: Maybe<{ done: number; total: number }>;
  error: string | null;
  retryable: boolean;
  cancellable: boolean;
}

export interface JobsResponse {
  summary: { pending: number; running: number; completed: number; failed: number; cancelled: number; concurrency: number; deferredForPlayback: boolean };
  jobs: JobDto[];
  byType: Record<string, { completed: number; failed: number }>;
}

export interface AdminSeriesRow {
  /** `movie` = película (un solo medio, sin temporadas). Ausente = serie. */
  kind?: 'movie';
  id: string;
  name: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  artworkSource: 'local' | 'generated' | 'tmdb' | 'none';
  seasons: number;
  episodes: number;
  sizeBytes: number;
  durationSeconds: number;
  probedEpisodes: number;
  thumbnails: number;
  resolutions: string[];
  videoCodecs: string[];
  audioCodecs: string[];
  missing: Array<{ season: number; numbers: number[] }>;
  warnings: string[];
  lastArtworkAt: number | null;
  hasMetadata: boolean;
  codecWarnings: number;
}

export interface AdminLibraryResponse {
  series: AdminSeriesRow[];
  totals: { series: number; episodes: number; sizeBytes: number; durationSeconds: number; thumbnails: number; probed: number; movies?: number; movieSizeBytes?: number; movieDurationSeconds?: number };
  lastScanAt: number | null;
  issues: Array<{ severity: string; kind: string; series: string; file?: string; message: string }>;
}

export interface ArtworkVersion {
  file: string;
  kind: 'poster' | 'backdrop';
  at: number;
  origin: string;
  url: string;
}

export interface ArtworkCandidate {
  id: string;
  season: number;
  episode: number;
  seconds: number;
  scores: { overall: number; sharpness: number; contrast: number; composition: number };
  url: string;
}

export interface ArtworkItemInfo {
  kind: 'poster' | 'backdrop';
  url: string | null;
  origin: 'local' | 'generated' | 'admin' | 'tmdb' | 'svg' | 'none';
  width: number | null;
  height: number | null;
  bytes: number | null;
  generatedAt: number | null;
  source: { season: number; episode: number; seconds: number } | null;
  editable: boolean;
  /** Procedencia (solo lo que se conoce; null = sin registro, no se inventa). */
  provenance: { generator: number | null; sha256: string | null; approved: boolean; locked: boolean; previous: string | null; hasBase: boolean;
    /** Solo imágenes de TMDB: de dónde salió y cuándo se descargó. */
    provider: { name: 'tmdb'; tmdbId: number; mediaType: 'tv' | 'movie'; filePath: string; language: string | null; width: number; height: number; downloadedAt: number } | null };
}

export interface ArtworkDetail {
  seriesId: string;
  name: string;
  poster: ArtworkItemInfo;
  backdrop: ArtworkItemInfo;
  /** Logo transparente (solo TMDB o archivo local). */
  logo: { url: string | null; origin: 'local' | 'tmdb' | 'none'; provider: ArtworkItemInfo['provenance']['provider']; locked: boolean };
  history: ArtworkVersion[];
  candidates: ArtworkCandidate[];
  candidatesAt: number | null;
  generatorVersion: number;
  note: string;
}

export interface AnalyticsResponse {
  days: number;
  from: number;
  totals: {
    watchedHours: number;
    playbacksStarted: number;
    playbacksCompleted: number;
    errors: number;
    mediaBytes: number;
    homeflixBytes: number;
    peakConcurrent: number;
    trendPct: Maybe<number>;
  };
  /** Reproducciones y horas vistas por tipo de contenido (datos reales de SQLite). */
  byKind?: { series: { hours: number; plays: number }; movies: { hours: number; plays: number } };
  topMovies?: Array<{ seriesId: string; name: string; hours: number; plays: number; completed: number }>;
  topSeries: Array<{ seriesId: string; name: string; hours: number; plays: number; completed: number }>;
  topEpisodes: Array<{ episodeId: string; label: string; hours: number; plays: number }>;
  byDevice: Array<{ deviceId: string; name: string; type: string; hours: number; plays: number }>;
  perDay: Array<{ day: string; hours: number; plays: number; errors: number; peak: number }>;
  byHour: Array<{ hour: number; hours: number }>;
  recentErrors: Array<{ ts: number; detail: string; seriesId: string | null }>;
}

export interface OverviewResponse {
  server: { status: 'ok'; version: string; startedAt: number; uptimeSeconds: number };
  metrics: Maybe<MetricsSample>;
  storage: Maybe<StorageInfo>;
  sessions: SessionsSummary;
  library: { series: number; episodes: number; movies?: number; thumbnails: number; episodesTotal: number; lastScanAt: number | null };
  jobs: { pending: number; running: number; failed: number };
  recentErrors: number;
  health: HealthStatus;
  streaming: {
    requests: number;
    status200: number;
    status206: number;
    status416: number;
    /** Cancelaciones normales de clientes (no son errores). */
    aborted: number;
    /** Errores reales del servidor al servir vídeo. */
    errors: number;
    active: number;
    bytesSent: number;
    ttfbAvgMs: Maybe<number>;
    ttfbP95Ms: Maybe<number>;
    latencyAvgMs: Maybe<number>;
  };
}

export interface LiveBundle {
  ts: number;
  metrics: Maybe<MetricsSample>;
  sessions: SessionsSnapshot;
  jobs: { pending: number; running: number; failed: number };
  streaming: OverviewResponse['streaming'];
}

export interface LogEntryDto {
  ts: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  component: string;
  message: string;
  ctx?: Record<string, unknown>;
}

export interface SettingsResponse {
  retention: { minuteDays: number; hourDays: number; eventDays: number; logDays: number };
  metricsIntervalMs: number;
  sessionTimeoutSeconds: number;
  adminIdleMinutes: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  mediaConcurrency: number;
  database: { sizeBytes: number; schemaVersion: number };
  logs: { files: number; bytes: number };
  audit: Array<{ ts: number; ip: string; action: string; target: string | null; ok: boolean; detail: string | null }>;
  devices: Array<{ id: string; name: string; customName: string | null; type: string; browser: string; os: string; ip: string; lastSeen: number }>;
  access: { transport: 'http' | 'https'; note: string };
}

// ---------- Integridad multimedia y duplicados ----------

export type IntegrityLevel = 'healthy' | 'warning' | 'critical' | 'unknown';

export interface IntegrityItem {
  seriesId: string;
  series: string;
  episodeId: string | null;
  code: string | null;
  file: string | null;
  kind: 'empty' | 'missing' | 'unreadable' | 'probe-error' | 'no-thumbnail' | 'numbering' | 'gap' | 'invalid-metadata';
  level: IntegrityLevel;
  message: string;
  /** Primera vez que se detectó (se conserva entre auditorías). */
  firstSeenAt: number;
}

export interface IntegrityReport {
  generatedAt: number;
  tookMs: number;
  /** true si se ejecutó FFprobe sobre los episodios sin analizar. */
  deep: boolean;
  level: IntegrityLevel;
  /** detected = archivos en el catálogo; valid = existen, se leen y no están vacíos; playable = además tienen vídeo analizado. */
  totals: {
    detected: number; valid: number; playable: number; unknown: number; probed: number; empty: number; missing: number; unreadable: number;
    probeErrors: number; noThumbnail: number; duplicateNumbering: number; missingEpisodes: number; invalidMetadata: number;
  };
  series: Array<{
    id: string; name: string; level: IntegrityLevel; episodes: number; empty: number; missing: number; unreadable: number; probeErrors: number;
    noThumbnail: number; duplicateNumbering: number; missingEpisodes: number; invalidMetadata: number; unknown: number;
  }>;
  items: IntegrityItem[];
  truncated: boolean;
}

export interface DuplicateReport {
  generatedAt: number;
  tookMs: number;
  scannedFiles: number;
  candidateFiles: number;
  hashedFiles: number;
  reusedHashes: number;
  hashedBytes: number;
  exact: Array<{
    sha256: string; size: number; reclaimableBytes: number; sameEpisode: boolean;
    files: Array<{ episodeId: string; series: string; code: string; file: string }>;
  }>;
  reclaimableBytes: number;
  numbering: Array<{ series: string; file: string | null; message: string }>;
  note: string;
}

export interface DuplicateStatus {
  state: 'idle' | 'running' | 'done' | 'failed';
  progress: { hashedFiles: number; totalFiles: number; hashedBytes: number; totalBytes: number } | null;
  startedAt: number | null;
  report: DuplicateReport | null;
  error?: string;
}

// ── Streaming Health (/admin/streaming) ───────────────────────────────────────
type StreamIncidentKind = 'server-error' | 'player-error' | 'reconnect' | 'prepare-failed' | 'unavailable';

export interface StreamIncidentDto {
  id: number;
  ts: number;
  kind: StreamIncidentKind;
  severity: 'info' | 'warn' | 'error';
  code: string | null;
  message: string | null;
  deviceName: string | null;
  playbackId: string | null;
  episodeLabel: string | null;
  route: string | null;
  repeats: number;
}

export interface StreamingHealth {
  generatedAt: number;
  live: {
    concurrentPlaybacks: number;
    peakConcurrentPlaybacks: number;
    devices: number;
    sessions: number;
    buffering: number;
    /** Suma de la velocidad HTTP observada por sesión (ventana ~5 s). */
    totalBps: number;
    /** Bytes servidos por /api/stream desde el arranque del servidor. */
    bytesSinceBoot: number;
    activeTransfers: number;
  };
  /** Reproducciones activas con su modo (null = aún no se conoce). */
  streams: StreamDto[];
  modes: { direct: number; remux: number; audioTranscode: number; videoTranscode: number; unknown: number };
  server: {
    cpuTotalPct: Maybe<number>;
    cpuProcessPct: Maybe<number>;
    memoryUsedPct: number;
    rssBytes: number;
    heapUsedBytes: number;
    eventLoopP99Ms: number;
  };
  /** Peticiones HTTP de vídeo desde el arranque. `cancelled` son cancelaciones normales; `errors`, fallos reales. */
  transfers: { requests: number; status206: number; status200: number; status416: number; cancelled: number; errors: number; ttfbAvgMs: Maybe<number>; ttfbP95Ms: Maybe<number> };
  /** Últimas 24 h (SQLite). `startup*` solo cuenta reproducciones en las que el reproductor midió el inicio. */
  last24h: {
    playbacks: number;
    startupSamples: number;
    startupAvgMs: Maybe<number>;
    startupP95Ms: Maybe<number>;
    bufferEvents: number;
    reconnects: number;
    cancelledRequests: number;
    playerErrors: number;
    bytes: number;
    byMode: Record<string, number>;
  };
  jobs: { running: number; queued: number; cancelledSinceBoot: number; list: Array<{ episodeLabel: string; mode: string; state: 'queued' | 'running'; progress: Maybe<number>; speed: Maybe<number> }> };
  incidents: StreamIncidentDto[];
  incidentCounts24h: Record<string, number>;
}

// ── TMDB (Artwork Studio) ─────────────────────────────────────────────────────
type TmdbMediaType = 'tv' | 'movie';
export type TmdbKindDto = 'poster' | 'backdrop' | 'logo';
export interface TmdbStatus { configured: boolean; provider: 'tmdb'; requests: number; languages: string[] }
interface TmdbMatchDto { tmdbId: number; mediaType: TmdbMediaType; title: string; year: number | null; by: 'manual' | 'auto'; at: number }
interface TmdbHitDto { id: number; mediaType: TmdbMediaType; title: string; originalTitle: string; year: number | null; overview: string; posterPath: string | null; score: number; reasons: string[]; originalLanguage: string }
export interface TmdbSearchResponse { mediaType: TmdbMediaType; verdict: 'confident' | 'ambiguous' | 'none'; current: TmdbMatchDto | null; query: string[]; results: TmdbHitDto[] }
export interface TmdbImageDto { kind: TmdbKindDto; filePath: string; width: number; height: number; language: string | null; voteAverage: number; voteCount: number; previewUrl: string; textless: boolean }
export interface TmdbImagesResponse { match: TmdbMatchDto; posters: TmdbImageDto[]; backdrops: TmdbImageDto[]; logos: TmdbImageDto[] }
export interface TmdbSeasonDto { season: number; filePath: string; previewUrl: string; current: boolean }
export interface TmdbBulkItemDto {
  id: string; name: string; mediaType: TmdbMediaType; verdict: 'confident' | 'ambiguous' | 'none' | 'matched' | 'error';
  match: { tmdbId: number; title: string; year: number | null; score: number | null; by: 'stored' | 'auto' } | null;
  alternatives: Array<{ tmdbId: number; title: string; year: number | null; score: number }>;
  plan: Partial<Record<TmdbKindDto, TmdbImageDto>>; skipped: Partial<Record<TmdbKindDto, string>>;
  state: 'pending' | 'ready' | 'applied' | 'skipped' | 'failed'; note?: string;
}
export interface TmdbBulkState { id: string; phase: 'idle' | 'previewing' | 'ready' | 'applying' | 'done'; language: string; total: number; done: number; startedAt: number; items: TmdbBulkItemDto[] }
