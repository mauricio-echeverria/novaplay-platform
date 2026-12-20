import { AlertTriangle, Info, X } from 'lucide-react';
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';

export type Tone = 'blue' | 'green' | 'yellow' | 'red' | 'purple' | 'gray';
export const TONE_HEX: Record<Tone, string> = { blue: '#5b9bff', green: '#34d399', yellow: '#fbbf24', red: '#f87171', purple: '#a78bfa', gray: '#8b97ad' };
const TONE_CLS: Record<Tone, string> = {
  blue: 'text-[#8db8ff] bg-[#5b9bff]/10 border-[#5b9bff]/25',
  green: 'text-[#5ee0b0] bg-[#34d399]/10 border-[#34d399]/25',
  yellow: 'text-[#fcd34d] bg-[#fbbf24]/10 border-[#fbbf24]/25',
  red: 'text-[#fca5a5] bg-[#f87171]/10 border-[#f87171]/25',
  purple: 'text-[#c4b5fd] bg-[#a78bfa]/10 border-[#a78bfa]/25',
  gray: 'text-[#9aa7bd] bg-white/5 border-white/10',
};

export function Card({ title, subtitle, actions, children, className = '' }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-lg border border-[#1b2436] bg-[#0e1420] ${className}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-[#1b2436] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-[0.8125rem] font-semibold tracking-wide text-[#dbe3f1]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[0.75rem] text-[#7d8aa3]">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Badge({ tone = 'gray', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium leading-4 ${TONE_CLS[tone]}`}>
      {children}
    </span>
  );
}

export const Dot = ({ tone }: { tone: Tone }) => <span className="inline-block h-2 w-2 rounded-full" style={{ background: TONE_HEX[tone] }} />;

/** Valor no disponible: siempre con el motivo, nunca un número inventado. */
export function Na({ reason }: { reason: string }) {
  return (
    <span title={reason} className="cursor-help border-b border-dotted border-[#7d8aa3] text-[#7d8aa3]">
      N/D
    </span>
  );
}

export function Stat({ label, value, sub, tone, scope }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; scope?: 'SO' | 'NovaPlay' }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[0.6875rem] uppercase tracking-wider text-[#7d8aa3]">
        <span>{label}</span>
        {scope && <Badge tone={scope === 'SO' ? 'blue' : 'purple'}>{scope === 'SO' ? 'Sistema' : 'NovaPlay'}</Badge>}
      </div>
      <div className="mt-1 truncate text-[1.375rem] font-semibold tabular-nums leading-7" style={tone ? { color: TONE_HEX[tone] } : undefined}>
        {value}
      </div>
      {sub && <div className="mt-0.5 break-words text-[0.75rem] text-[#7d8aa3]">{sub}</div>}
    </div>
  );
}

export function Meter({ value, max = 100, tone = 'blue', label }: { value: number | null; max?: number; tone?: Tone; label?: string }) {
  const f = value === null ? 0 : Math.max(0, Math.min(1, value / max));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded bg-white/[0.06]" role="meter" aria-label={label} aria-valuenow={value ?? undefined} aria-valuemin={0} aria-valuemax={max}>
      <div className="h-full rounded" style={{ width: `${f * 100}%`, background: TONE_HEX[tone] }} />
    </div>
  );
}

export const loadTone = (v: number | null, warn = 70, bad = 90): Tone => (v === null ? 'gray' : v >= bad ? 'red' : v >= warn ? 'yellow' : 'green');

export function Button({ variant = 'default', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'danger' | 'ghost' }) {
  const v = {
    default: 'border-[#27334b] bg-[#141c2c] text-[#dbe3f1] hover:bg-[#1a2438]',
    primary: 'border-[#6d28d9] bg-[#7C3AED] text-white hover:bg-[#8b5cf6]',
    danger: 'border-[#a23b3b] bg-[#8f2d2d] text-white hover:bg-[#a63636]',
    ghost: 'border-transparent bg-transparent text-[#9aa7bd] hover:bg-white/5 hover:text-white',
  }[variant];
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-[0.8125rem] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5b9bff] disabled:cursor-not-allowed disabled:opacity-45 ${v} ${className}`}
    />
  );
}

export function Notice({ tone = 'blue', children }: { tone?: Tone; children: ReactNode }) {
  const Icon = tone === 'red' || tone === 'yellow' ? AlertTriangle : Info;
  return (
    <div className={`flex items-start gap-2 rounded-md border px-3 py-2 text-[0.8125rem] ${TONE_CLS[tone]}`} role={tone === 'red' ? 'alert' : 'status'}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-dashed border-[#27334b] px-4 py-8 text-center text-[0.8125rem] text-[#7d8aa3]">{children}</div>;
}

export function Spinner() {
  return <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/10 border-t-[#A78BFA]" aria-label="Cargando" />;
}

export function Loading({ error }: { error?: string | null }) {
  return error ? <Notice tone="red">{error}</Notice> : <div className="flex justify-center py-10"><Spinner /></div>;
}

export function Modal({ title, onClose, children, footer, wide = false }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`max-h-[90vh] w-full ${wide ? 'max-w-4xl' : 'max-w-md'} overflow-auto rounded-lg border border-[#27334b] bg-[#0e1420] shadow-2xl`}>
        <header className="flex items-center justify-between border-b border-[#1b2436] px-4 py-3">
          <h3 className="text-[0.9375rem] font-semibold">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 text-[#7d8aa3] hover:bg-white/5 hover:text-white"><X className="h-4 w-4" /></button>
        </header>
        <div className="space-y-3 p-4 text-[0.8125rem] text-[#c3cde0]">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-[#1b2436] px-4 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[1.25rem] font-semibold tracking-tight text-white">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[0.8125rem] text-[#7d8aa3]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-[#27334b]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`h-8 px-3 text-[0.8125rem] font-medium transition-colors ${o.value === value ? 'bg-[#1d2c4a] text-white' : 'bg-[#101826] text-[#8b97ad] hover:text-white'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const inputCls = 'h-8 rounded-md border border-[#27334b] bg-[#0b111c] px-2.5 text-[0.8125rem] text-[#dbe3f1] placeholder:text-[#5d6b85] focus:border-[#5b9bff] focus:outline-none';

export const Th = ({ children, className = '' }: { children?: ReactNode; className?: string }) => (
  <th className={`whitespace-nowrap px-3 py-2 text-left text-[0.6875rem] font-medium uppercase tracking-wider text-[#7d8aa3] ${className}`}>{children}</th>
);
export const Td = ({ children, className = '', title }: { children?: ReactNode; className?: string; title?: string }) => (
  <td title={title} className={`px-3 py-2 align-middle text-[0.8125rem] ${className}`}>{children}</td>
);
