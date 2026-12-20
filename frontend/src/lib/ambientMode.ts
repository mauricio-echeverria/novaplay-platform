/** Modo Ambiente (TV): ajustes por DISPOSITIVO (no por perfil) y reglas puras de activación. */
export const AMBIENT_OPTIONS = [0, 3, 5, 10, 15] as const;
export type AmbientMinutes = (typeof AMBIENT_OPTIONS)[number];
const KEY = 'novaplay.ambient.minutes';

/** Por defecto: 10 min en televisores (pantalla fija = riesgo de quemado) y apagado en el resto. */
export function getAmbientMinutes(isTv: boolean, storage: Pick<Storage, 'getItem'> = localStorage): AmbientMinutes {
  const raw = storage.getItem(KEY);
  const n = raw === null ? NaN : Number(raw);
  if ((AMBIENT_OPTIONS as readonly number[]).includes(n)) return n as AmbientMinutes;
  return isTv ? 10 : 0;
}
export function setAmbientMinutes(v: AmbientMinutes, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(KEY, String(v));
  window.dispatchEvent(new Event('novaplay-ambient'));
}

/** Pantallas donde nunca se activa: reproducción, vinculación por QR y control remoto. */
const AMBIENT_BLOCKED_PATHS = [/^\/watch\//, /^\/pair/, /^\/connect/, /^\/remote/, /^\/admin/];
export const ambientBlockedPath = (path: string) => AMBIENT_BLOCKED_PATHS.some((r) => r.test(path));

export interface AmbientGate { minutes: AmbientMinutes; idleMs: number; path: string; videoPlaying: boolean; dialogOpen: boolean; hidden: boolean }
export function shouldActivateAmbient(g: AmbientGate): boolean {
  return g.minutes > 0 && g.idleMs >= g.minutes * 60_000 && !ambientBlockedPath(g.path) && !g.videoPlaying && !g.dialogOpen && !g.hidden;
}

export interface Slide { id: string; kind: 'series' | 'movie'; name: string; year?: number; genres: string[]; backdropUrl: string; logoUrl: string | null }

/** Baraja determinista (semilla) para que la pruebas sean reproducibles. */
export function shuffle<T>(items: T[], rnd: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

/** Posición del bloque de texto: cambia en cada diapositiva para que ningún elemento fijo quede encendido horas. */
const INFO_POSITIONS = ['bottom-left', 'top-right', 'bottom-right', 'top-left'] as const;
export const infoPosition = (n: number) => INFO_POSITIONS[((n % INFO_POSITIONS.length) + INFO_POSITIONS.length) % INFO_POSITIONS.length]!;
