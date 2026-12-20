import { useSyncExternalStore } from 'react';

/** Store mínimo respaldado por localStorage, sincronizado entre componentes y pestañas. */
export function createPersistentStore<T>(key: string, initial: T) {
  const read = (): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  };
  let state = read();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());

  window.addEventListener('storage', (e) => {
    if (e.key === key) {
      state = read();
      emit();
    }
  });

  const store = {
    get: () => state,
    set(next: T) {
      state = next;
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* cuota llena o modo privado: seguimos en memoria */
      }
      emit();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { store, useValue: () => useSyncExternalStore(store.subscribe, store.get) };
}
