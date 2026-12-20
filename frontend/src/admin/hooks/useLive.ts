import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LiveBundle, MetricsSample } from '@contracts/admin';
import { get } from '../services/api';

type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'stale';
interface State {
  bundle: LiveBundle | null;
  history: MetricsSample[];
  status: LiveStatus;
  lastUpdate: number | null;
  intervalMs: number;
}

/** Una única conexión SSE compartida por toda la interfaz de administración (sin peticiones duplicadas). */
let state: State = { bundle: null, history: [], status: 'connecting', lastUpdate: null, intervalMs: 4000 };
const subs = new Set<() => void>();
let source: EventSource | null = null;
let authCheck = 0;

const emit = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
};

function open() {
  if (source) return;
  source = new EventSource('/api/admin/metrics/events');
  source.addEventListener('snapshot', (ev) => {
    try {
      const b = JSON.parse((ev as MessageEvent<string>).data) as LiveBundle;
      const hist = b.metrics && b.metrics.ts !== state.history[state.history.length - 1]?.ts ? [...state.history, b.metrics].slice(-90) : state.history;
      emit({ bundle: b, history: hist, status: 'live', lastUpdate: Date.now() });
    } catch {
      /* mensaje corrupto: se ignora */
    }
  });
  source.onerror = () => {
    emit({ status: 'reconnecting' });
    // EventSource no expone el 401: se comprueba la sesión (máx. cada 10 s) para volver al login si caducó.
    if (Date.now() - authCheck > 10_000) {
      authCheck = Date.now();
      void get('/metrics/current').then((r) => emit({ intervalMs: (r as { intervalMs?: number }).intervalMs ?? state.intervalMs })).catch(() => undefined);
    }
  };
}

function close() {
  source?.close();
  source = null;
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  if (subs.size === 1) open();
  return () => {
    subs.delete(fn);
    if (subs.size === 0) {
      close();
      state = { ...state, status: 'connecting' };
    }
  };
};

export function useLive(): State & { stale: boolean; ageSeconds: number | null } {
  const s = useSyncExternalStore(subscribe, () => state);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const age = s.lastUpdate ? now - s.lastUpdate : null;
  const stale = age !== null && age > Math.max(12_000, s.intervalMs * 3);
  return { ...s, status: stale && s.status === 'live' ? 'stale' : s.status, stale, ageSeconds: age === null ? null : Math.round(age / 1000) };
}
