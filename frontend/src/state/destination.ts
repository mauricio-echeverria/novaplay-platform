import { useSyncExternalStore } from 'react';
import { interpretOpen, type PlayNotice } from '../lib/destination';
import { ConnectError, connectApi, readPaired } from '../lib/connectClient';

/**
 * Destino de reproducción de ESTA sesión: null = este dispositivo; si no, un televisor vinculado elegido de forma explícita.
 * Vive en sessionStorage (se conserva durante la sesión; una pestaña nueva siempre empieza en «Este dispositivo»).
 */
const KEY = 'novaplay:dest:v1';
export interface Destination { id: string; name: string }
interface State { dest: Destination | null; notice: (PlayNotice & { episodeId: string }) | null }

const read = (): Destination | null => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<Destination> | null;
    return v && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id, name: v.name } : null;
  } catch { return null; }
};
let s: State = { dest: typeof sessionStorage === 'undefined' ? null : read(), notice: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { s = { ...s, ...p }; subs.forEach((l) => l()); };
const store = { get: () => s, subscribe: (l: () => void) => (subs.add(l), () => subs.delete(l)) };
export const useDestination = () => useSyncExternalStore(store.subscribe, store.get);

export function setDestination(d: Destination | null): void {
  try { if (d) sessionStorage.setItem(KEY, JSON.stringify(d)); else sessionStorage.removeItem(KEY); } catch { /* sin almacenamiento */ }
  set({ dest: d, notice: null });
}
export const dismissNotice = () => set({ notice: null });

/** ¿Este navegador es el propio televisor vinculado? Entonces siempre reproduce en local. */
export const isSelfReceiver = () => !!readPaired();
export const remoteTarget = (): Destination | null => (isSelfReceiver() ? null : s.dest);

/** Envía «abrir» al televisor elegido. El resultado (éxito, confirmación de reemplazo, error) se publica en `notice`. */
export async function playRemote(episodeId: string, replace = false): Promise<void> {
  const d = s.dest;
  if (!d) return;
  try {
    const r = await connectApi.command(d.id, 'open', { episodeId }, replace);
    set({ notice: { ...interpretOpen(r, d.name), episodeId } });
  } catch (e) {
    if (e instanceof ConnectError && (e.status === 404 || e.status === 401)) { setDestination(null); set({ notice: { kind: 'error', device: d.name, message: `«${d.name}» ya no está vinculado. Vuelves a reproducir en este dispositivo.`, episodeId } }); return; }
    set({ notice: { kind: 'error', device: d.name, message: e instanceof ConnectError ? e.message : 'Error de red.', episodeId } });
  }
}
