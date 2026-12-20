import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { pinSubmit } from '../../lib/pinFlow';
import { PinPad } from './PinPad';

export interface PinRequest {
  title: string;
  hint?: string;
  /** Pide el PIN dos veces (crear o cambiar). */
  confirm?: boolean;
  okLabel?: string;
}

interface Open extends PinRequest {
  step: 1 | 2;
  first: string;
  error: string | null;
}

/**
 * Diálogo de PIN con el teclado numérico de NovaPlay (mando, teclado físico y táctil). Sustituye a `window.prompt`.
 * `ask()` devuelve el PIN introducido o `null` si se cancela. La validación real sigue en el servidor.
 */
export function usePinDialog(): { ask: (r: PinRequest) => Promise<string | null>; dialog: ReactNode } {
  const [st, setSt] = useState<Open | null>(null);
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const close = useCallback((v: string | null) => {
    resolver.current?.(v);
    resolver.current = null;
    setSt(null);
    opener.current?.focus({ preventScroll: true });
  }, []);

  const ask = useCallback((r: PinRequest) => {
    opener.current = document.activeElement as HTMLElement | null;
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
      setSt({ ...r, step: 1, first: '', error: null });
    });
  }, []);

  const onSubmit = (pin: string) => {
    if (!st) return;
    const r = pinSubmit({ confirm: !!st.confirm, step: st.step, first: st.first, error: null }, pin);
    if ('done' in r) close(r.done);
    else setSt({ ...st, step: r.next.step, first: r.next.first, error: r.next.error });
  };

  const open = st !== null;
  const stepKey = st ? `${st.step}-${st.error ?? ''}` : '';
  // Al abrir (y al pasar a la confirmación) el foco entra en el teclado; al cerrar vuelve a quien lo abrió.
  useEffect(() => {
    if (open) document.querySelector<HTMLElement>('[role=dialog][aria-modal=true] [data-autofocus]')?.focus({ preventScroll: true });
  }, [open, stepKey]);

  const dialog = st && (
    <div role="dialog" aria-modal="true" aria-label={st.title} className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-sm rounded-card bg-ink-900 p-6 text-center shadow-2xl ring-1 ring-white/10">
        <h2 className="text-xl font-bold">{st.title}</h2>
        <p className="mb-5 mt-1 text-caption text-ink-300">{st.confirm && st.step === 2 ? 'Repite el PIN para confirmarlo' : st.hint ?? 'Introduce el PIN (4 a 8 dígitos)'}</p>
        <PinPad key={`${st.step}-${st.error ?? ''}`} error={st.error} okLabel={st.confirm && st.step === 1 ? 'Siguiente' : st.okLabel ?? 'OK'} onSubmit={onSubmit} onBack={() => close(null)} />
        <button type="button" data-focusable onClick={() => close(null)} className="btn btn-quiet mt-4 h-10 px-5">Cancelar</button>
      </div>
    </div>
  );
  return { ask, dialog };
}
