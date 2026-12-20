import { createPersistentStore } from '../lib/storage';
import { profileStore, setFavorite, useProfileStore } from './profile';

// Modo heredado (sin perfiles): localStorage. Con perfil activo: servidor. La clave heredada nunca se borra (origen de la migración).
const LEGACY_FAVORITES_KEY = 'homeflix:favorites:v1';
const { store, useValue } = createPersistentStore<string[]>(LEGACY_FAVORITES_KEY, []);

export function useFavorites(): string[] {
  const legacy = useValue();
  const p = useProfileStore();
  return p.phase === 'active' ? p.favorites : legacy;
}

export function toggleFavorite(seriesId: string): void {
  const p = profileStore.get();
  if (p.phase === 'active') {
    void setFavorite(seriesId, !p.favorites.includes(seriesId));
    return;
  }
  const cur = store.get();
  store.set(cur.includes(seriesId) ? cur.filter((id) => id !== seriesId) : [...cur, seriesId]);
}

export const legacyFavorites = (): string[] => store.get();
