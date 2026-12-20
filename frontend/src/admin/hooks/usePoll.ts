import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminApiError, get } from '../services/api';

export interface Poll<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
  updatedAt: number | null;
}

/** GET periódico (se pausa con la pestaña oculta). Sin solapar peticiones. */
export function usePoll<T>(path: string | null, intervalMs = 0): Poll<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const inflight = useRef(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!path || inflight.current) return;
    inflight.current = true;
    const my = ++seq.current;
    try {
      const r = await get<T>(path);
      if (my === seq.current) {
        setData(r);
        setError(null);
        setUpdatedAt(Date.now());
      }
    } catch (e) {
      if (my === seq.current) setError(e instanceof AdminApiError ? e.message : 'Error de red');
    } finally {
      inflight.current = false;
      if (my === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setLoading(!!path);
    setData(null);
    void load();
    if (!path || intervalMs <= 0) return undefined;
    const t = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, intervalMs);
    return () => window.clearInterval(t);
  }, [path, intervalMs, load]);

  return { data, error, loading, reload: () => void load(), updatedAt };
}
