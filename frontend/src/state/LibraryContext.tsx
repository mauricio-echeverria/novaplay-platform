import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { plural } from '../lib/format';
import type { LibraryStats, MovieDto, SeriesDto } from '../types/api';
import { migrateProgress } from './progress';

type Status = 'loading' | 'ready' | 'error';

interface LibraryValue {
  series: SeriesDto[];
  movies: MovieDto[];
  stats: LibraryStats | null;
  status: Status;
  error: string | null;
  refreshing: boolean;
  toast: string | null;
  reload: () => Promise<void>;
  /** Pide al backend reescanear el disco y recarga el catálogo. */
  refresh: () => Promise<void>;
}

const Ctx = createContext<LibraryValue | null>(null);
const POLL_MS = 30_000;
/** Mientras el servidor procesa miniaturas/artwork en segundo plano se consulta más a menudo. */
const POLL_BUSY_MS = 4_000;

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [series, setSeries] = useState<SeriesDto[]>([]);
  const [movies, setMovies] = useState<MovieDto[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const reload = useCallback(async () => {
    try {
      const [data, mv] = await Promise.all([api.listSeries(), api.listMovies().catch(() => null)]);
      setSeries(data.series);
      if (mv) setMovies(mv);
      setStats(data.stats);
      setStatus('ready');
      setError(null);
    } catch (e) {
      // Un fallo de sondeo no debe tumbar una biblioteca ya cargada.
      setStatus((s) => (s === 'ready' ? s : 'error'));
      setError((e as Error).message);
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const { changes } = await api.refreshLibrary();
      await reload();
      const parts: string[] = [];
      if (changes.seriesAdded.length) parts.push(`+${plural(changes.seriesAdded.length, 'serie', 'series')}`);
      if (changes.episodesAdded) parts.push(`+${plural(changes.episodesAdded, 'episodio', 'episodios')}`);
      if (changes.seriesRemoved.length) parts.push(`-${plural(changes.seriesRemoved.length, 'serie', 'series')}`);
      if (changes.episodesRemoved) parts.push(`-${plural(changes.episodesRemoved, 'episodio', 'episodios')}`);
      showToast(parts.length ? `Biblioteca actualizada · ${parts.join(' · ')}` : 'Biblioteca actualizada · sin cambios');
    } catch (e) {
      showToast(`No se pudo actualizar: ${(e as Error).message}`);
    } finally {
      setRefreshing(false);
    }
  }, [reload, showToast]);

  // IDs antiguos (antes de reorganizar carpetas) → nuevos: se migra el progreso guardado, una vez por sesión.
  useEffect(() => {
    api
      .getMigrations()
      .then((migrations) => migrateProgress(migrations, (id) => api.getEpisode(id)))
      .catch(() => undefined);
  }, []);

  const busy = (stats?.pendingJobs ?? 0) > 0;
  useEffect(() => {
    void reload();
    const id = window.setInterval(() => void reload(), busy ? POLL_BUSY_MS : POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload, busy]);

  const value = useMemo(
    () => ({ series, movies, stats, status, error, refreshing, toast, reload, refresh }),
    [series, movies, stats, status, error, refreshing, toast, reload, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLibrary(): LibraryValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLibrary debe usarse dentro de <LibraryProvider>');
  return v;
}
