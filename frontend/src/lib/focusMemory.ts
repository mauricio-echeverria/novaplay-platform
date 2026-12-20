/**
 * Memoria de foco por pantalla: al volver (Atrás) a una pantalla, el mando recupera el elemento donde estaba.
 * Los elementos se identifican con `data-focus-key` (estable: ID de serie/episodio o nombre de acción).
 */
const memory = new Map<string, string>();

export function rememberFocus(path: string, el: Element | null): void {
  const key = el instanceof HTMLElement ? el.closest<HTMLElement>('[data-focus-key]')?.dataset.focusKey : undefined;
  if (key) memory.set(path, key);
}

export function recalledFocus(path: string): string | undefined {
  return memory.get(path);
}
