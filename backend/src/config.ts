import os from 'node:os';
import path from 'node:path';

/** Raíz del proyecto (homeflix/). Funciona igual desde src/ (tsx) y dist/ (node). */
export const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');

export interface Config {
  projectRoot: string;
  /** Ruta absoluta (resuelta respecto a la raíz del proyecto, nunca al cwd). */
  mediaRoot: string;
  /** media/peliculas: biblioteca de películas (por defecto, hermana de la de series). */
  moviesRoot: string;
  port: number;
  host: string;
  scanIntervalSeconds: number;
  frontendDist: string;
  /** Carátulas generadas (SVG). Se pueden borrar sin riesgo: se regeneran solas. */
  generatedArtworkDir: string;
  /** TMDB (solo carátulas/metadatos, solo servidor). El token jamás se registra ni se envía al navegador. */
  tmdb: { token: string | null; apiBase?: string; imageBase?: string; dir: string };
  /** Miniaturas de episodios (data/thumbnails). */
  thumbnailsDir: string;
  /** Caché de FFprobe/miniaturas (data/media-info). */
  mediaInfoDir: string;
  /** Manifiestos de reorganización física de series (data/reorg). */
  reorgDir: string;
  /** Trabajos FFmpeg simultáneos (limita CPU/memoria). */
  mediaConcurrency: number;
  /** Carpeta data/ (nunca contiene medios originales). */
  dataDir: string;
  /** SQLite local (data/homeflix.db): métricas agregadas, eventos y sesiones de reproducción. */
  dbPath: string;
  /** Registros estructurados con rotación (data/logs). */
  logsDir: string;
  /** Credencial del administrador (data/admin.json): solo contiene un hash scrypt, nunca la contraseña. */
  adminFile: string;
  /** Hash scrypt de la contraseña (alternativa a admin.json; útil para despliegues sin escritura en data/). */
  adminPasswordHash: string | null;
  /** Motor de reproducción: caché de variantes compatibles (data/playback-cache), límite en bytes, encoder y concurrencia. */
  playbackCacheDir: string;
  playbackCacheMaxBytes: number;
  playbackEncoder: 'auto' | 'videotoolbox' | 'libx264';
  playbackConcurrency: number;
  /** Intervalo de muestreo del colector de métricas (ms). */
  metricsIntervalMs: number;
  retention: {
    /** Agregados por minuto (días). */
    minuteDays: number;
    /** Agregados por hora (días). */
    hourDays: number;
    /** Eventos y reproducciones (días). */
    eventDays: number;
    /** Registros en disco (días). */
    logDays: number;
  };
  /** Segundos sin latido tras los que una pestaña se da por desconectada. */
  sessionTimeoutSeconds: number;
  /** Duración máxima (inactividad) de una sesión de administrador, en minutos. */
  adminIdleMinutes: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

function resolveMediaRoot(value: string, projectRoot: string): string {
  if (value === '~' || value.startsWith('~/')) {
    return path.join(os.homedir(), value.slice(1));
  }
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(projectRoot, value);
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${name} debe ser un entero positivo (valor recibido: "${raw}")`);
  }
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, projectRoot = PROJECT_ROOT): Config {
  const port = parsePositiveInt(env.PORT, 3000, 'PORT');
  if (port < 1 || port > 65535) throw new Error(`PORT fuera de rango: ${port}`);
  const dataDir = env.DATA_DIR?.trim() ? resolveMediaRoot(env.DATA_DIR.trim(), projectRoot) : path.join(projectRoot, 'data');
  return {
    projectRoot,
    mediaRoot: resolveMediaRoot(env.MEDIA_ROOT?.trim() || './media/serie', projectRoot),
    moviesRoot: env.MOVIES_ROOT?.trim() ? resolveMediaRoot(env.MOVIES_ROOT.trim(), projectRoot) : path.join(path.dirname(resolveMediaRoot(env.MEDIA_ROOT?.trim() || './media/serie', projectRoot)), 'peliculas'),
    port,
    host: env.HOST?.trim() || '0.0.0.0',
    // 0 desactiva el escaneo periódico.
    scanIntervalSeconds: parsePositiveInt(env.SCAN_INTERVAL_SECONDS, 30, 'SCAN_INTERVAL_SECONDS'),
    frontendDist: env.FRONTEND_DIST?.trim() ? path.resolve(env.FRONTEND_DIST.trim()) : path.join(projectRoot, 'frontend', 'dist'),
    generatedArtworkDir: path.join(dataDir, 'generated-artwork'),
    tmdb: { token: env.TMDB_READ_ACCESS_TOKEN?.trim() || null, ...(env.TMDB_API_BASE?.trim() ? { apiBase: env.TMDB_API_BASE.trim() } : {}), ...(env.TMDB_IMAGE_BASE?.trim() ? { imageBase: env.TMDB_IMAGE_BASE.trim() } : {}), dir: path.join(dataDir, 'tmdb') },
    thumbnailsDir: path.join(dataDir, 'thumbnails'),
    mediaInfoDir: path.join(dataDir, 'media-info'),
    reorgDir: path.join(dataDir, 'reorg'),
    mediaConcurrency: Math.min(8, Math.max(1, parsePositiveInt(env.MEDIA_JOB_CONCURRENCY, 2, 'MEDIA_JOB_CONCURRENCY'))),
    dataDir,
    dbPath: path.join(dataDir, 'homeflix.db'),
    logsDir: path.join(dataDir, 'logs'),
    adminFile: path.join(dataDir, 'admin.json'),
    adminPasswordHash: env.ADMIN_PASSWORD_HASH?.trim() || null,
    playbackCacheDir: path.join(dataDir, 'playback-cache'),
    playbackCacheMaxBytes: Math.round(Math.max(1, Number(env.PLAYBACK_CACHE_MAX_GB) || 20) * 1024 ** 3),
    playbackEncoder: env.PLAYBACK_ENCODER === 'libx264' || env.PLAYBACK_ENCODER === 'videotoolbox' ? env.PLAYBACK_ENCODER : 'auto',
    playbackConcurrency: Math.min(4, Math.max(1, parsePositiveInt(env.PLAYBACK_CONCURRENCY, 2, 'PLAYBACK_CONCURRENCY'))),
    metricsIntervalMs: Math.min(30_000, Math.max(1000, parsePositiveInt(env.METRICS_INTERVAL_MS, 4000, 'METRICS_INTERVAL_MS'))),
    retention: {
      minuteDays: Math.max(1, parsePositiveInt(env.RETENTION_MINUTE_DAYS, 7, 'RETENTION_MINUTE_DAYS')),
      hourDays: Math.max(1, parsePositiveInt(env.RETENTION_HOUR_DAYS, 30, 'RETENTION_HOUR_DAYS')),
      eventDays: Math.max(1, parsePositiveInt(env.RETENTION_EVENT_DAYS, 90, 'RETENTION_EVENT_DAYS')),
      logDays: Math.max(1, parsePositiveInt(env.RETENTION_LOG_DAYS, 14, 'RETENTION_LOG_DAYS')),
    },
    sessionTimeoutSeconds: Math.max(20, parsePositiveInt(env.SESSION_TIMEOUT_SECONDS, 60, 'SESSION_TIMEOUT_SECONDS')),
    adminIdleMinutes: Math.max(1, parsePositiveInt(env.ADMIN_IDLE_MINUTES, 30, 'ADMIN_IDLE_MINUTES')),
    logLevel: (['debug', 'info', 'warn', 'error'] as const).find((l) => l === env.LOG_LEVEL) ?? 'info',
  };
}
