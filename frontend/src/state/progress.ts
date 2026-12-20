import { createPersistentStore } from '../lib/storage';
import { applyLocalProgress, profileStore, useProfileStore } from './profile';

export interface ProgressEntry {
  episodeId: string;
  seriesId: string;
  seriesName: string;
  season: number;
  number: number;
  title: string;
  position: number;
  duration: number;
  updatedAt: number;
  completed: boolean;
  /** Solo con perfil: quitado de «Continuar viendo» (el progreso se conserva). */
  hidden?: boolean;
}

// Modo heredado (sin perfiles): localStorage. Con perfil activo: servidor (la posición llega por los eventos de reproducción).
const LEGACY_PROGRESS_KEY = 'homeflix:progress:v1';
const { store, useValue } = createPersistentStore<Record<string, ProgressEntry>>(LEGACY_PROGRESS_KEY, {});

export function useProgressMap(): Record<string, ProgressEntry> {
  const legacy = useValue();
  const p = useProfileStore();
  return p.phase === 'active' ? p.progress : legacy;
}
export const getProgress = (episodeId: string): ProgressEntry | undefined =>
  (profileStore.get().phase === 'active' ? profileStore.get().progress : store.get())[episodeId];

export function saveProgress(entry: ProgressEntry): void {
  if (profileStore.get().phase === 'active') applyLocalProgress(entry);
  else store.set({ ...store.get(), [entry.episodeId]: entry });
}

export const legacyProgress = (): Record<string, ProgressEntry> => store.get();

export const fraction = (e: ProgressEntry) => (e.duration > 0 ? Math.min(1, e.position / e.duration) : 0);
export const isInProgress = (e: ProgressEntry) => !e.completed && e.position >= 10 && fraction(e) < 0.95;

/** Último episodio en curso por serie, más recientes primero. Solo series que siguen existiendo. */
export function continueWatching(map: Record<string, ProgressEntry>, existingSeriesIds: Set<string>): ProgressEntry[] {
  const bySeries = new Map<string, ProgressEntry>();
  for (const e of Object.values(map)) {
    if (!existingSeriesIds.has(e.seriesId)) continue;
    const cur = bySeries.get(e.seriesId);
    if (!cur || e.updatedAt > cur.updatedAt) bySeries.set(e.seriesId, e);
  }
  return [...bySeries.values()].filter((e) => !e.hidden && isInProgress(e)).sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface PlayTarget {
  episodeId: string;
  label: string;
}

/**
 * Qué reproducir al pulsar "Reproducir" en una serie:
 * - episodio en curso más reciente → "Continuar"
 * - si el último visto terminó → el siguiente episodio
 * - si no hay historial → el primero.
 */
export function pickPlayTarget(
  episodes: Array<{ id: string; season: number; number: number; nextEpisodeId: string | null }>,
  map: Record<string, ProgressEntry>,
): PlayTarget | null {
  const first = episodes[0];
  if (!first) return null;
  const ids = new Set(episodes.map((e) => e.id));
  const latest = Object.values(map)
    .filter((e) => ids.has(e.episodeId))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!latest) return { episodeId: first.id, label: 'Reproducir' };
  if (isInProgress(latest)) return { episodeId: latest.episodeId, label: latest.season === 0 ? `Continuar especial ${latest.number}` : `Continuar T${latest.season} · E${latest.number}` };
  const next = episodes.find((e) => e.id === latest.episodeId)?.nextEpisodeId;
  if (latest.completed && next) {
    const n = episodes.find((e) => e.id === next);
    return { episodeId: next, label: n ? (n.season === 0 ? `Siguiente: especial ${n.number}` : `Siguiente T${n.season} · E${n.number}`) : 'Siguiente episodio' };
  }
  return { episodeId: first.id, label: 'Reproducir' };
}

export interface Migration {
  id: string;
  appliedAt: number;
  map: Record<string, string>;
}

const APPLIED_KEY = 'homeflix:migrations:v1';
const readApplied = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(APPLIED_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
};

type EpisodeInfo = { seriesId: string; seriesName: string; season: number; number: number; title: string };

/**
 * Tras reorganizar la biblioteca (scripts/reorganize-series.mjs) los IDs de episodio pueden cambiar.
 * El backend publica cada operación en /api/library/aliases (`migrations`). Cada una se aplica UNA vez por navegador
 * y solo al progreso guardado ANTES de la reorganización (los IDs antiguos pueden coincidir con IDs nuevos válidos).
 * Se aplica sobre una instantánea (no secuencialmente) y se refrescan temporada/número/título del episodio.
 */
export async function migrateProgress(migrations: Migration[], lookup: (episodeId: string) => Promise<EpisodeInfo | null>): Promise<number> {
  const applied = new Set(readApplied());
  let total = 0;
  for (const mg of [...migrations].sort((a, b) => a.appliedAt - b.appliedAt)) {
    if (applied.has(mg.id)) continue;
    const snapshot = store.get();
    const kept: Record<string, ProgressEntry> = {};
    const moved: ProgressEntry[] = [];
    for (const [key, entry] of Object.entries(snapshot)) {
      const to = mg.map[key];
      if (to && to !== key && entry.updatedAt < mg.appliedAt) {
        const info = await lookup(to).catch(() => null);
        moved.push({ ...entry, episodeId: to, ...(info ?? {}) });
      } else kept[key] = entry;
    }
    for (const m of moved) {
      const existing = kept[m.episodeId];
      if (!existing || m.updatedAt > existing.updatedAt) kept[m.episodeId] = m;
    }
    if (moved.length) store.set(kept);
    total += moved.length;
    applied.add(mg.id);
    try {
      localStorage.setItem(APPLIED_KEY, JSON.stringify([...applied]));
    } catch {
      /* sin almacenamiento: se reintentará la próxima vez */
    }
  }
  return total;
}
