import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { apiUrl, cinemaEvent } from '../lib/api';
import { getAmbientMinutes, infoPosition, shouldActivateAmbient, shuffle, type AmbientMinutes, type Slide } from '../lib/ambientMode';
import { prefersReducedMotion } from '../lib/device';
import { useLibrary } from '../state/LibraryContext';

const SLIDE_MS = 18_000;
const POS_CLASS = { 'bottom-left': 'bottom-[9%] left-[6%] items-start text-left', 'bottom-right': 'bottom-[9%] right-[6%] items-end text-right', 'top-left': 'top-[9%] left-[6%] items-start text-left', 'top-right': 'top-[9%] right-[6%] items-end text-right' } as const;

/**
 * Modo Ambiente: tras la inactividad configurada (por dispositivo) muestra fondos cinematográficos con el logo original,
 * año y géneros. Sin sonido ni vídeo. Cualquier tecla/toque lo cierra al instante (y esa pulsación no actúa sobre la app).
 * Nunca en reproducción, vinculación por QR, diálogos abiertos o pestaña oculta. El bloque de texto cambia de esquina en cada
 * diapositiva y el conjunto se atenúa levemente para evitar elementos estáticos persistentes (quemado de pantalla).
 */
export function AmbientMode({ isTv }: { isTv: boolean }) {
  const { pathname } = useLocation();
  const { series, movies } = useLibrary();
  const [minutes, setMinutes] = useState<AmbientMinutes>(() => getAmbientMinutes(isTv));
  const [active, setActive] = useState(false);
  const lastInput = useRef(Date.now());
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    const on = () => setMinutes(getAmbientMinutes(isTv));
    window.addEventListener('novaplay-ambient', on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener('novaplay-ambient', on); window.removeEventListener('storage', on); };
  }, [isTv]);

  // Actividad: cualquier entrada reinicia el reloj. Si está activo, la primera pulsación solo cierra.
  useEffect(() => {
    const events = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'] as const;
    const onInput = (e: Event) => {
      lastInput.current = Date.now();
      setActive((was) => {
        if (was && e.type !== 'pointermove') { e.stopPropagation(); e.preventDefault(); }
        return false;
      });
    };
    for (const ev of events) window.addEventListener(ev, onInput, { capture: true, passive: false });
    return () => { for (const ev of events) window.removeEventListener(ev, onInput, { capture: true } as EventListenerOptions); };
  }, []);

  useEffect(() => {
    if (minutes === 0) { setActive(false); return undefined; }
    const id = window.setInterval(() => {
      const playing = Array.from(document.querySelectorAll('video')).some((v) => !v.paused && !v.ended);
      const dialogOpen = !!document.querySelector('[role="dialog"], [role="alertdialog"], [data-ambient-block]');
      if (shouldActivateAmbient({ minutes, idleMs: Date.now() - lastInput.current, path: pathRef.current, videoPlaying: playing, dialogOpen, hidden: document.visibilityState === 'hidden' })) {
        setActive((was) => { if (!was) cinemaEvent('ambient'); return true; });
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [minutes]);
  // Al cambiar de pantalla (p. ej. una orden de NovaPlay Connect) se cierra.
  useEffect(() => { setActive(false); lastInput.current = Date.now(); }, [pathname]);

  const slides = useMemo<Slide[]>(() => {
    const out: Slide[] = [];
    for (const s of series) if (s.backdropUrl && (s.availableEpisodeCount ?? 1) > 0) out.push({ id: s.id, kind: 'series', name: s.name, year: s.year, genres: s.genres.slice(0, 3), backdropUrl: s.backdropUrl, logoUrl: s.logoUrl ?? null });
    for (const m of movies) if (m.backdropUrl && m.available) out.push({ id: m.id, kind: 'movie', name: m.title, year: m.year, genres: m.genres.slice(0, 3), backdropUrl: m.backdropUrl, logoUrl: m.logoUrl ?? null });
    return out;
  }, [series, movies]);

  if (!active || slides.length === 0) return null;
  return <AmbientStage slides={slides} />;
}

function AmbientStage({ slides }: { slides: Slide[] }) {
  const order = useMemo(() => shuffle(slides, Math.random), [slides]);
  const [i, setI] = useState(0);
  const reduced = prefersReducedMotion();
  useEffect(() => {
    const id = window.setInterval(() => setI((n) => n + 1), SLIDE_MS);
    return () => window.clearInterval(id);
  }, []);
  // Precarga la siguiente para que el fundido no muestre un hueco.
  useEffect(() => { const nx = order[(i + 1) % order.length]; if (nx) new Image().src = apiUrl(nx.backdropUrl); }, [i, order]);
  const cur = order[i % order.length]!;
  const pos = infoPosition(i);
  return (
    <div className="fixed inset-0 z-[100] overflow-hidden bg-black" role="presentation" aria-hidden="true" data-ambient-stage>
      <div key={cur.id + ':' + i} className="absolute inset-0 animate-[ambient-in_2.5s_ease-out_both]">
        <img src={apiUrl(cur.backdropUrl)} alt="" draggable={false} className="h-full w-full object-cover" style={reduced ? undefined : { animation: `ambient-drift ${SLIDE_MS + 3000}ms linear both`, willChange: 'transform' }} />
        <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,0.75)_0%,rgba(0,0,0,0.2)_45%,rgba(0,0,0,0.25)_100%)]" />
        <div className={`absolute flex max-w-[44%] flex-col gap-3 ${POS_CLASS[pos]}`}>
          {cur.logoUrl ? <img src={apiUrl(cur.logoUrl)} alt="" draggable={false} className="max-h-[14vh] max-w-full object-contain drop-shadow-[0_0.25rem_1.5rem_rgba(0,0,0,0.6)]" /> : <p className="font-display text-hero drop-shadow-[0_0.25rem_1.5rem_rgba(0,0,0,0.6)]">{cur.name}</p>}
          <p className="text-lead font-medium text-white/80">{[cur.year, ...cur.genres].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-0 bg-black/10" />
    </div>
  );
}
