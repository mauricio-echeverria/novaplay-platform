/**
 * Reglas puras de la rotación del destacado (testeables sin DOM).
 * Se pausa con una sola serie, si el usuario prefiere menos movimiento, si la pestaña está oculta,
 * con el puntero encima o durante un tiempo tras interactuar (teclado/mando) dentro del destacado.
 */
export const ROTATE_EVERY_MS = 9000;
export const INTERACTION_PAUSE_MS = 20000;

export interface RotationState {
  count: number;
  hovered: boolean;
  hidden: boolean;
  reducedMotion: boolean;
  lastInteraction: number;
  now: number;
}

export function shouldRotate(s: RotationState): boolean {
  if (s.count < 2 || s.hovered || s.hidden || s.reducedMotion) return false;
  return s.now - s.lastInteraction >= INTERACTION_PAUSE_MS;
}

export const nextIndex = (i: number, count: number) => (count > 0 ? (i + 1) % count : 0);

/** Series candidatas al destacado: primero las que tienen backdrop real; como máximo `limit`. */
export function pickFeatured<T extends { backdropUrl: string | null; addedAt: number }>(series: T[], limit = 5): T[] {
  const withBackdrop = series.filter((s) => s.backdropUrl);
  const pool = withBackdrop.length ? withBackdrop : series;
  return [...pool].sort((a, b) => b.addedAt - a.addedAt).slice(0, limit);
}
