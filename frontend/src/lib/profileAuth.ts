/**
 * Sesión de perfil de ESTE dispositivo: token opaco emitido por el servidor al elegir un perfil (y PIN si lo tiene).
 * No es una credencial de administrador. Se guarda en localStorage; el servidor solo conserva su hash.
 */
const KEY = 'novaplay:profile:v1';

export interface SavedProfile {
  profileId: string;
  token: string;
}

export function readSaved(): SavedProfile | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SavedProfile> | null;
    return v && typeof v.token === 'string' && typeof v.profileId === 'string' ? { profileId: v.profileId, token: v.token } : null;
  } catch {
    return null;
  }
}

export function writeSaved(s: SavedProfile | null): void {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* almacenamiento bloqueado: la sesión de perfil no persistirá */
  }
}

export const getProfileToken = (): string | null => readSaved()?.token ?? null;
export const PROFILE_HEADER = 'X-NovaPlay-Profile';
