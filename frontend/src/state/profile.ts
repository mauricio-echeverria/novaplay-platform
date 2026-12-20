import { useSyncExternalStore } from 'react';
import type { HistoryDto, ImportSummary, LocalImport, ProfileDetail, ProfilePrefs, ProfilePublic, ProgressDto, ProfileState } from '@contracts/profile';
import { PROFILE_HEADER, getProfileToken, readSaved, writeSaved } from '../lib/profileAuth';
import { getDeviceId } from '../lib/telemetry';
import type { ProgressEntry } from './progress';

/**
 * Perfiles y sincronización entre dispositivos.
 *  - legacy : no hay perfiles en el servidor (o no se pudo consultar) → favoritos/progreso siguen en este navegador.
 *  - gate   : hay perfiles y este dispositivo aún no eligió uno → «¿Quién está viendo?».
 *  - active : perfil elegido; favoritos y progreso viven en el servidor (SQLite) y se refrescan cada pocos segundos.
 * Elegir un perfil NO es autenticación de administrador. El servidor nunca confía en un profileId suelto: solo en el token.
 */
type Phase = 'loading' | 'legacy' | 'gate' | 'active';

interface ProfileStoreState {
  phase: Phase;
  profiles: ProfilePublic[];
  lastProfileId: string | null;
  profile: ProfileDetail | null;
  rev: number;
  favorites: string[];
  progress: Record<string, ProgressEntry>;
  /** El servidor no responde: se muestra lo último conocido y se reintenta. */
  offline: boolean;
}

let s: ProfileStoreState = { phase: 'loading', profiles: [], lastProfileId: null, profile: null, rev: -1, favorites: [], progress: {}, offline: false };
const listeners = new Set<() => void>();
const set = (p: Partial<ProfileStoreState>) => {
  s = { ...s, ...p };
  listeners.forEach((l) => l());
};
export const profileStore = { get: () => s, subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)) };
export const useProfileStore = () => useSyncExternalStore(profileStore.subscribe, profileStore.get);
export const isActive = () => s.phase === 'active';

export class ProfileApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = auth ? getProfileToken() : null;
  if (token) headers[PROFILE_HEADER] = token;
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ProfileApiError(0, 'NETWORK', 'No se pudo conectar con el servidor de NovaPlay.');
  }
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } } & T;
  if (!res.ok) throw new ProfileApiError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? `Error ${res.status}`);
  return json;
}

const toEntry = (d: ProgressDto): ProgressEntry => ({
  episodeId: d.episodeId, seriesId: d.seriesId, seriesName: d.seriesName, season: d.season, number: d.number, title: d.title,
  position: d.position, duration: d.duration, updatedAt: d.updatedAt, completed: d.completed, hidden: d.hidden,
});

function applyState(st: ProfileState): void {
  const progress: Record<string, ProgressEntry> = {};
  for (const p of st.progress) progress[p.episodeId] = toEntry(p);
  set({ phase: 'active', profile: st.profile, rev: st.rev, favorites: st.favorites.map((f) => f.seriesId), progress, offline: false });
}

function dropSession(): void {
  writeSaved(null);
  set({ phase: s.profiles.length ? 'gate' : 'legacy', profile: null, rev: -1, favorites: [], progress: {} });
}

/** Descarga el estado del perfil. Con `force` ignora el contador (revisión) y siempre trae todo. */
export async function syncNow(force = false): Promise<void> {
  if (!getProfileToken()) return;
  try {
    const out = await call<ProfileState | { unchanged: true; rev: number }>('GET', `/api/profile/state${!force && s.rev >= 0 ? `?rev=${s.rev}` : ''}`);
    if ('unchanged' in out) {
      if (s.offline) set({ offline: false });
      return;
    }
    applyState(out);
  } catch (e) {
    if (e instanceof ProfileApiError && e.status === 401) dropSession();
    else set({ offline: true });
  }
}

/** Primera carga: lista de perfiles, último perfil de este dispositivo y sesión guardada. */
async function initProfiles(): Promise<void> {
  try {
    const out = await call<{ profiles: ProfilePublic[]; lastProfileId: string | null }>('GET', `/api/profiles?device=${encodeURIComponent(getDeviceId())}`, undefined, false);
    set({ profiles: out.profiles, lastProfileId: out.lastProfileId ?? readSaved()?.profileId ?? null });
    if (!out.profiles.length) {
      writeSaved(null);
      set({ phase: 'legacy', profile: null, offline: false });
      return;
    }
    if (readSaved()) {
      await syncNow(true);
      if (s.phase === 'active') return;
    }
    set({ phase: 'gate', offline: false });
  } catch {
    // Sin servidor: se conserva el modo anterior si ya había uno.
    set({ phase: s.phase === 'loading' ? 'legacy' : s.phase, offline: true });
  }
}

async function refreshProfiles(): Promise<void> {
  const out = await call<{ profiles: ProfilePublic[]; lastProfileId: string | null }>('GET', `/api/profiles?device=${encodeURIComponent(getDeviceId())}`, undefined, false);
  set({ profiles: out.profiles, lastProfileId: out.lastProfileId });
}

export async function selectProfile(id: string, pin?: string): Promise<void> {
  const out = await call<{ token: string; profile: ProfileDetail }>('POST', `/api/profiles/${id}/select`, { pin, deviceId: getDeviceId() }, false);
  writeSaved({ profileId: id, token: out.token });
  set({ lastProfileId: id });
  await syncNow(true);
}

export async function leaveProfile(): Promise<void> {
  try {
    if (getProfileToken()) await call('POST', '/api/profile/logout', {});
  } catch {
    /* si falla, de todos modos se olvida la sesión localmente */
  }
  dropSession();
  await refreshProfiles().catch(() => undefined);
}

export async function createProfile(input: { name: string; avatar: string; color: string; pin?: string; prefs?: ProfilePrefs }): Promise<ProfilePublic> {
  const out = await call<{ profile: ProfilePublic }>('POST', '/api/profiles', input, false);
  await refreshProfiles().catch(() => undefined);
  return out.profile;
}

export async function updateProfile(patch: { name?: string; avatar?: string; color?: string; prefs?: ProfilePrefs; pin?: string | null; currentPin?: string }): Promise<void> {
  await call('PATCH', '/api/profile', patch);
  await syncNow(true);
  await refreshProfiles().catch(() => undefined);
}

export async function archiveProfile(id: string, currentPin?: string): Promise<void> {
  await call('POST', `/api/profiles/${id}/archive`, { confirm: true, currentPin });
  if (readSaved()?.profileId === id) dropSession();
  await refreshProfiles().catch(() => undefined);
  if (!s.profiles.length) set({ phase: 'legacy' });
}

// ── favoritos ────────────────────────────────────────────────────────────────
export async function setFavorite(seriesId: string, on: boolean): Promise<void> {
  const prev = s.favorites;
  set({ favorites: on ? (prev.includes(seriesId) ? prev : [...prev, seriesId]) : prev.filter((x) => x !== seriesId) });
  try {
    await call(on ? 'PUT' : 'DELETE', `/api/profile/favorites/${encodeURIComponent(seriesId)}`, on ? {} : undefined);
    await syncNow(true);
  } catch (e) {
    set({ favorites: prev });
    if (e instanceof ProfileApiError && e.status === 401) dropSession();
  }
}

// ── progreso ─────────────────────────────────────────────────────────────────
/** Reflejo inmediato en pantalla; el servidor recibe la posición por los eventos de reproducción (telemetría). */
export function applyLocalProgress(entry: ProgressEntry): void {
  set({ progress: { ...s.progress, [entry.episodeId]: { ...entry, hidden: false } } });
}

export async function progressAction(episodeId: string, action: 'restart' | 'watched' | 'unwatched' | 'hide'): Promise<void> {
  try {
    await call('POST', '/api/profile/progress/action', { episodeId, action });
  } finally {
    await syncNow(true);
  }
}

export const loadHistory = async (): Promise<HistoryDto[]> => (await call<{ history: HistoryDto[] }>('GET', '/api/profile/history?limit=300')).history;
export const deleteHistoryEntry = async (id: number): Promise<void> => void (await call('DELETE', `/api/profile/history/${id}`));

export async function importLocalData(data: LocalImport, dryRun: boolean): Promise<ImportSummary> {
  const out = await call<ImportSummary>('POST', '/api/profile/import', dryRun ? { ...data, dryRun: true } : { ...data, dryRun: false, confirm: true });
  if (!dryRun) await syncNow(true);
  return out;
}

// ── sincronización periódica ─────────────────────────────────────────────────
const POLL_MS = 10_000;
export function startProfileSync(): () => void {
  void initProfiles();
  const tick = () => {
    if (document.visibilityState === 'hidden') return;
    if (s.phase === 'active') void syncNow();
    else if (s.phase === 'loading' || s.offline) void initProfiles();
  };
  const timer = window.setInterval(tick, POLL_MS);
  const onVisible = () => document.visibilityState === 'visible' && tick();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', tick);
  window.addEventListener('online', tick);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', tick);
    window.removeEventListener('online', tick);
  };
}
