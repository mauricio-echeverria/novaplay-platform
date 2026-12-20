import { Delete } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** Teclado numérico navegable con mando (flechas + Enter) y con teclado físico. PIN de 4 a 8 dígitos. */
export function PinPad({ onSubmit, error, busy, onBack, okLabel = 'OK' }: { onSubmit: (pin: string) => void; error?: string | null; busy?: boolean; onBack?: () => void; okLabel?: string }) {
  const [pin, setPin] = useState('');
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;
  useEffect(() => {
    if (error) setPin('');
  }, [error]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        setPin((p) => (p.length < 8 ? p + e.key : p));
      } else if (e.key === 'Backspace' && pinRef.current.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setPin((p) => p.slice(0, -1));
      } else if (e.key === 'Enter' && pinRef.current.length >= 4 && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        submitRef.current(pinRef.current);
      } else if ((e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.keyCode === 10009 || e.keyCode === 461) && onBack) {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onBack]);
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
  return (
    <div className="mx-auto w-[16rem]">
      <div className="mb-4 flex h-6 items-center justify-center gap-2" aria-label={`${pin.length} dígitos`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <span key={i} className={`h-3 w-3 rounded-full ${i < pin.length ? 'bg-flix' : 'bg-white/20'}`} />
        ))}
      </div>
      <p role="alert" className="mb-3 min-h-[1.25rem] text-center text-caption text-rose-300">{error ?? ''}</p>
      <div className="grid grid-cols-3 gap-2">
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            data-focusable
            data-autofocus={k === '5' ? '' : undefined}
            disabled={busy || (k === 'ok' && pin.length < 4)}
            aria-label={k === 'del' ? 'Borrar' : k === 'ok' ? 'Aceptar' : k}
            onClick={() => (k === 'del' ? setPin((p) => p.slice(0, -1)) : k === 'ok' ? onSubmit(pin) : setPin((p) => (p.length < 8 ? p + k : p)))}
            className={`btn ${k === 'ok' ? 'btn-brand' : 'btn-secondary'} h-12 justify-center px-2 ${k === 'ok' && okLabel.length > 3 ? 'text-sm' : 'text-lg'} font-bold`}
          >
            {k === 'del' ? <Delete /> : k === 'ok' ? okLabel : k}
          </button>
        ))}
      </div>
    </div>
  );
}
