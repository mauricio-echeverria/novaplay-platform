import { useEffect } from 'react';

/**
 * Navegación espacial para mando a distancia / teclado.
 * Cualquier elemento con `data-focusable` participa; las flechas mueven el foco al vecino más cercano.
 */
export type Dir = 'up' | 'down' | 'left' | 'right';

const KEY_DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
const CODE_DIRS: Record<number, Dir> = { 38: 'up', 40: 'down', 37: 'left', 39: 'right' };
// Escape, Backspace, Samsung (10009), LG webOS (461), VIDAA/Hisense usa Backspace/Escape habitualmente.
const BACK_CODES = new Set([27, 8, 10009, 461]);
const BACK_KEYS = new Set(['Escape', 'GoBack', 'BrowserBack', 'XF86Back']);

const isTyping = (el: Element | null) => !!el && el.matches('input, textarea, select, [contenteditable="true"]');

function focusables(): HTMLElement[] {
  // Con un diálogo modal abierto el foco queda atrapado en él (sin escapar al fondo).
  const modals = document.querySelectorAll<HTMLElement>('[aria-modal="true"],[data-focus-scope]');
  const scope: ParentNode = modals.length ? modals[modals.length - 1]! : document;
  return Array.from(scope.querySelectorAll<HTMLElement>('[data-focusable]')).filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
}

const smooth = () => (document.documentElement.classList.contains('tv') ? 'auto' : 'smooth') as ScrollBehavior;

export function focusElement(el: HTMLElement, dir?: Dir) {
  el.focus({ preventScroll: true });
  // Dentro del destacado (arriba de la página) se vuelve al inicio: el hero se ve entero.
  if (el.closest('[data-scroll-top]')) {
    window.scrollTo({ top: 0, behavior: smooth() });
    return;
  }
  const vertical = dir === 'up' || dir === 'down' || dir === undefined;
  el.scrollIntoView({ block: vertical ? 'center' : 'nearest', inline: 'center', behavior: smooth() });
}

/**
 * Foco inicial de una pantalla. Con `restoreKey` (al volver con Atrás) se recupera el elemento recordado;
 * si no existe, `data-autofocus`, y si tampoco, el primer elemento fuera de la barra de navegación.
 */
export function focusInitial(restoreKey?: string): boolean {
  const items = focusables();
  if (restoreKey) {
    const target = items.find((e) => e.dataset.focusKey === restoreKey);
    if (target) {
      focusElement(target);
      return true;
    }
  }
  const active = document.activeElement as HTMLElement | null;
  if (active && active.hasAttribute('data-focusable') && active !== document.body) return true;
  // Superficies que gestionan su propio foco (el reproductor: Enter = play, ←/→ = saltar).
  if (active?.closest('[data-focus-owner]')) return true;
  const target = items.find((e) => e.hasAttribute('data-autofocus')) ?? items.find((e) => !e.closest('[data-nav]'));
  if (target) {
    target.focus({ preventScroll: true });
    return true;
  }
  return false;
}

function findNext(current: HTMLElement, dir: Dir, items: HTMLElement[]): HTMLElement | null {
  return findNextRect(current.getBoundingClientRect(), dir, items.filter((e) => e !== current).map((el) => ({ el, rect: el.getBoundingClientRect() })));
}

interface Rect { left: number; top: number; width: number; height: number; right: number; bottom: number }

/** Pura (testeable): vecino más cercano en la dirección pedida. Horizontal: debe compartir fila. */
export function findNextRect<T>(c: Rect, dir: Dir, candidates: Array<{ el: T; rect: Rect }>): T | null {
  const cx = c.left + c.width / 2;
  const cy = c.top + c.height / 2;
  let best: T | null = null;
  let bestScore = Infinity;
  for (const { el, rect: r } of candidates) {
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    // Distancias entre bordes (no entre centros): una tarjeta ancha justo debajo gana a un botón lejano en diagonal.
    const gapX = Math.max(0, r.left - c.right, c.left - r.right);
    const gapY = Math.max(0, r.top - c.bottom, c.top - r.bottom);
    let score: number;
    if (dir === 'left' || dir === 'right') {
      if (dir === 'right' ? dx <= 1 : dx >= -1) continue;
      if (r.top >= c.bottom || r.bottom <= c.top) continue; // debe compartir fila
      score = gapX + Math.abs(dy) * 2;
    } else {
      if (dir === 'down' ? dy <= 1 : dy >= -1) continue;
      score = gapY + gapX * 2.5 + Math.abs(dx) * 0.05; // a igualdad, el más centrado
    }
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function move(dir: Dir) {
  const items = focusables();
  if (!items.length) return;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !items.includes(active)) {
    const first = items.find((e) => e.hasAttribute('data-autofocus')) ?? items[0]!;
    focusElement(first, dir);
    return;
  }
  let next = findNext(active, dir, items);
  // Entre carruseles: al entrar en otra fila se vuelve al elemento que tenía el foco la última vez (como en las apps de TV).
  const row = next?.closest<HTMLElement>('[data-row]');
  if (next && row && row !== active.closest('[data-row]')) {
    // …o, si nunca se visitó, a la pestaña seleccionada (p. ej. la temporada activa).
    const remembered =
      (row.dataset.lastFocus && items.find((e) => e.dataset.focusKey === row.dataset.lastFocus && row.contains(e))) ||
      items.find((e) => e.getAttribute('aria-selected') === 'true' && row.contains(e));
    if (remembered) next = remembered;
  }
  if (next) {
    if (row && next.dataset.focusKey) row.dataset.lastFocus = next.dataset.focusKey;
    focusElement(next, dir);
  }
}

function isBackKey(e: KeyboardEvent): boolean {
  return BACK_KEYS.has(e.key) || BACK_CODES.has(e.keyCode) || (e.key === 'Backspace');
}

export function useSpatialNavigation(onBack: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined;
    const root = document.documentElement;
    const onKeyDown = (e: KeyboardEvent) => {
      // Cualquier tecla activa el modo "mando": se muestra el anillo de foco (aunque otro componente la consuma).
      root.classList.add('using-keys');
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;

      const dir = KEY_DIRS[e.key] ?? CODE_DIRS[e.keyCode];
      const typing = isTyping(e.target as Element);
      if (dir) {
        if (typing && (dir === 'left' || dir === 'right')) return; // edición de texto
        e.preventDefault();
        move(dir);
        return;
      }
      if (isBackKey(e)) {
        if (typing) {
          if (e.key === 'Escape') (e.target as HTMLElement).blur();
          return; // Backspace en un input borra texto
        }
        e.preventDefault();
        onBack();
      }
    };
    const onPointer = () => root.classList.remove('using-keys');
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('touchstart', onPointer, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('touchstart', onPointer);
    };
  }, [onBack, enabled]);
}
