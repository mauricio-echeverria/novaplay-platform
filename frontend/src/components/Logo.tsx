import { BRAND } from '../brand';

/**
 * Identidad NovaPlay. Isotipo: una estrella de cuatro puntas (nova) con un botón de reproducción en el centro.
 * Variantes: color (degradado violeta + blanco) y monocromática (currentColor). Nombre y colores: `brand.json`.
 */
type Variant = 'color' | 'mono';

const MARK_STAR = 'M24 3.5C25.2 15.5 32.5 22.8 44.5 24 32.5 25.2 25.2 32.5 24 44.5 22.8 32.5 15.5 25.2 3.5 24 15.5 22.8 22.8 15.5 24 3.5Z';
const MARK_PLAY = 'M20.6 18.4v11.2c0 .8.9 1.3 1.6.9l9.2-5.6c.6-.4.6-1.3 0-1.7l-9.2-5.6c-.7-.4-1.6.1-1.6.8Z';

export function LogoMark({ className = '', variant = 'color', title }: { className?: string; variant?: Variant; title?: string }) {
  const mono = variant === 'mono';
  return (
    <svg viewBox="0 0 48 48" className={className} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {mono ? (
        <>
          <mask id="np-mark-cut">
            <rect width="48" height="48" fill="#fff" />
            <path d={MARK_PLAY} fill="#000" />
          </mask>
          <path d={MARK_STAR} fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" mask="url(#np-mark-cut)" />
        </>
      ) : (
        <>
          <defs>
            <linearGradient id="np-mark-fill" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={BRAND.colors.secondary} />
              <stop offset="1" stopColor={BRAND.colors.primary} />
            </linearGradient>
          </defs>
          <path d={MARK_STAR} fill="url(#np-mark-fill)" stroke="url(#np-mark-fill)" strokeWidth="2" strokeLinejoin="round" />
          <path d={MARK_PLAY} fill="#fff" />
        </>
      )}
    </svg>
  );
}

/** Logotipo horizontal: isotipo + "NOVAPLAY" (Bebas Neue, PLAY en violeta). Escala con font-size. */
export function Logo({ className = '', variant = 'color', showMark = true }: { className?: string; variant?: Variant; showMark?: boolean }) {
  const [a, b] = BRAND.wordmarkParts;
  return (
    <span className={`inline-flex select-none items-center gap-[0.3em] leading-none ${className}`} aria-label={BRAND.name} role="img">
      {showMark && <LogoMark className="h-[1.7em] w-[1.7em] -translate-y-[0.06em]" variant={variant} />}
      <span aria-hidden="true" className="font-display text-[1.75em] tracking-[0.08em]">
        <span className={variant === 'mono' ? '' : 'text-white'}>{a}</span>
        <span className={variant === 'mono' ? 'opacity-70' : 'text-flix-400'}>{b}</span>
      </span>
    </span>
  );
}
