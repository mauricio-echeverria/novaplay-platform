import type { PlayerSegment } from '@contracts/segments';
import type { Migration } from '../state/progress';
import type { EpisodeDto, EpisodeSearchHit, LibraryStats, MovieDto, RefreshChanges, SeriesDetailDto, SeriesDto } from '../types/api';

/** Vacío = mismo origen (backend sirve el frontend). Un cliente separado (p. ej. Android TV) fijaría VITE_API_BASE. */
const BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? '';

export const apiUrl = (path: string) => `${BASE}${path}`;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), init);
  } catch {
    throw new ApiError(0, 'No se pudo conectar con el servidor de NovaPlay.');
  }
  if (!res.ok) {
    let message = `Error ${res.status}`;
    try {
      message = (await res.json()).error?.message ?? message;
    } catch {
      /* cuerpo no JSON */
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

export const api = {
  listSeries: () => request<{ series: SeriesDto[]; stats: LibraryStats }>('/api/series'),
  listMovies: async () => (await request<{ movies: MovieDto[] }>('/api/movies')).movies,
  searchMovies: async (q: string, signal?: AbortSignal) => (await request<{ results: MovieDto[] }>(`/api/search/movies?q=${encodeURIComponent(q)}`, { signal })).results,
  getSeries: (id: string) => request<SeriesDetailDto>(`/api/series/${id}`),
  searchEpisodes: async (q: string, signal?: AbortSignal) => (await request<{ results: EpisodeSearchHit[] }>(`/api/search/episodes?q=${encodeURIComponent(q)}`, { signal })).results,
  getEpisode: (id: string) => request<EpisodeDto>(`/api/episodes/${id}`),
  getSegments: async (id: string) => (await request<{ segments: PlayerSegment[] }>(`/api/episodes/${id}/segments`)).segments,
  getMigrations: async () => (await request<{ migrations: Migration[] }>('/api/library/aliases')).migrations,
  refreshLibrary: () => request<{ stats: LibraryStats; changes: RefreshChanges }>('/api/library/refresh', { method: 'POST' }),
};

/** Contadores de uso del cine (lista cerrada en el servidor). Nunca interrumpe la reproducción. */
export function cinemaEvent(name: 'skip_intro' | 'skip_recap' | 'skip_credits' | 'auto_next' | 'next_click' | 'ambient'): void {
  void fetch(apiUrl('/api/cinema/event'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }), keepalive: true }).catch(() => undefined);
}
