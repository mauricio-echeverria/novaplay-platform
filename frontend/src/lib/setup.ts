import { apiUrl } from './api';

/** Estado del asistente de primera instalación (solo activo con base y biblioteca vacías). */
export interface SetupStatus {
  needed: boolean;
  adminConfigured?: boolean;
  profileCount?: number;
  catalog?: { series: number; movies: number };
  ffmpegAvailable?: boolean;
  tmdbConfigured?: boolean;
  mediaRoot?: string;
  moviesRoot?: string;
  mediaRootExists?: boolean;
  moviesRootExists?: boolean;
  port?: number;
  urls?: string[];
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), init);
  } catch {
    throw new Error('No se pudo conectar con el servidor de NovaPlay.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message ?? `Error ${res.status}`);
  return body as T;
}

export const getSetupStatus = () => call<SetupStatus>('/api/setup/status');

export const createAdminAccount = (password: string) =>
  call<{ ok: true }>('/api/setup/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });

export const createFirstProfile = (name: string, avatar: string, color: string) =>
  call<{ profile: { id: string } }>('/api/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, avatar, color }),
  });

export const scanLibrary = () => call<{ stats: { seriesCount: number; movieCount: number } }>('/api/library/refresh', { method: 'POST' });
