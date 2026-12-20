import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export interface DropdownOption { key: string; label: string; count?: number }

/**
 * Selector desplegable accesible con mando: el menú atrapa el foco (`data-focus-scope`), Atrás/Escape lo cierra
 * y el foco vuelve al botón. `multi` permite varias opciones (no cierra al elegir).
 */
export function Dropdown({ label, value, options, multi = false, onChange, icon, focusKey, align = 'left' }: {
  label: string;
  value: string[];
  options: DropdownOption[];
  multi?: boolean;
  onChange: (next: string[]) => void;
  icon?: ReactNode;
  focusKey: string;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = (restore = true) => {
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return undefined;
    const sel = root.current?.querySelector<HTMLElement>('[aria-pressed="true"],[aria-checked="true"]') ?? root.current?.querySelector<HTMLElement>('[role=menuitemcheckbox],[role=menuitemradio]');
    sel?.focus({ preventScroll: true });
    sel?.scrollIntoView({ block: 'nearest' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'Backspace' || e.keyCode === 10009 || e.keyCode === 461) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  const chosen = options.filter((o) => value.includes(o.key));
  const summary = multi ? (chosen.length ? `${label} · ${chosen.length}` : label) : chosen[0]?.label ?? label;

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        data-focusable
        data-focus-key={focusKey}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-10 items-center gap-2 rounded-pill px-4 text-caption font-semibold transition-colors ${multi && chosen.length ? 'bg-flix/25 text-white ring-1 ring-flix-400' : 'bg-white/[0.07] text-ink-100 hover:bg-white/[0.12]'}`}
      >
        {icon}
        <span className="max-w-[12rem] truncate">{summary}</span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          data-focus-scope
          className={`absolute z-40 mt-2 max-h-[min(22rem,60vh)] w-[min(18rem,86vw)] overflow-y-auto rounded-card bg-ink-900/98 p-1.5 shadow-2xl ring-1 ring-white/10 backdrop-blur ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {options.map((o) => {
            const on = value.includes(o.key);
            return (
              <button
                key={o.key}
                type="button"
                role={multi ? 'menuitemcheckbox' : 'menuitemradio'}
                aria-checked={on}
                aria-pressed={on}
                data-focusable
                data-focus-key={`${focusKey}-${o.key}`}
                onClick={() => {
                  if (multi) onChange(on ? value.filter((k) => k !== o.key) : [...value, o.key]);
                  else {
                    onChange([o.key]);
                    close();
                  }
                }}
                className={`flex w-full items-center gap-3 rounded-[0.6rem] px-3 py-2 text-left text-body ${on ? 'bg-flix/25 text-white' : 'text-ink-200 hover:bg-white/10'}`}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">{on && <Check className="h-4 w-4 text-flix-300" />}</span>
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.count !== undefined && <span className="text-caption tabular-nums text-ink-400">{o.count}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
