import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dropdown } from './Dropdown';
import { DURATION_LABEL, MOVIE_TYPE_LABEL, RESOLUTION_LABEL, TYPE_LABEL, type Facets, type Filters, type WatchState } from '../lib/discovery';

const WATCH_LABEL: Record<WatchState, string> = { unstarted: 'Sin comenzar', 'in-progress': 'En progreso', completed: 'Completadas' };

function Chip({ active, onClick, children, k }: { active: boolean; onClick: () => void; children: ReactNode; k: string }) {
  return (
    <button type="button" aria-pressed={active} data-focusable data-focus-key={k} onClick={onClick}
      className={`whitespace-nowrap rounded-pill px-4 py-2 text-caption font-semibold transition-colors ${active ? 'bg-flix text-white' : 'bg-white/[0.07] text-ink-300 hover:text-white'}`}>
      {children}
    </button>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h3 className="eyebrow mb-2 text-ink-400">{title}</h3>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

/**
 * Panel de filtros avanzados (oculto por defecto): lateral en escritorio/TV, hoja inferior en móvil.
 * Trabaja sobre un borrador: «Aplicar» lo confirma, «Cerrar» (o Atrás/Escape) lo descarta.
 */
export function FiltersPanel({ filters, facets, onApply, onClose, movies = false }: { filters: Filters; facets: Facets; onApply: (patch: Partial<Filters>) => void; onClose: () => void; movies?: boolean }) {
  const typeLabel = movies ? MOVIE_TYPE_LABEL : TYPE_LABEL;
  const [d, setD] = useState<Filters>(filters);
  const ref = useRef<HTMLDivElement>(null);
  const toggle = <K extends keyof Filters>(k: K, v: Filters[K]) => setD((x) => ({ ...x, [k]: x[k] === v ? (Array.isArray(v) ? [] : typeof v === 'boolean' ? false : null) : v }) as Filters);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role=menu][data-focus-scope]')) return; // un desplegable abierto gestiona Atrás/Escape primero
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'Backspace' || e.keyCode === 10009 || e.keyCode === 461) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const yearOptions = facets.years;
  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Filtros">
      <button type="button" aria-label="Cerrar filtros" tabIndex={-1} onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-black/70" />
      <div ref={ref} className="absolute bottom-0 right-0 flex max-h-[88vh] w-full flex-col rounded-t-[1.25rem] bg-ink-900 shadow-2xl ring-1 ring-white/10 sm:inset-y-0 sm:max-h-none sm:w-[26rem] sm:rounded-none sm:rounded-l-[1.25rem] tv:w-[34rem]">
        <header className="flex items-center justify-between px-6 pb-3 pt-5">
          <h2 className="text-xl font-bold">Filtros</h2>
          <button type="button" data-focusable data-focus-key="filters-x" onClick={onClose} aria-label="Cerrar" className="btn btn-quiet btn-icon"><X /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
          {facets.types.length > 0 && (
            <Group title="Tipo de contenido">
              {facets.types.map((t) => <Chip key={t.key} k={`fp-type-${t.key}`} active={d.type === t.key} onClick={() => toggle('type', t.key)}>{typeLabel[t.key]} · {t.count}</Chip>)}
            </Group>
          )}
          <Group title="Estado de reproducción">
            <Chip k="fp-fav" active={d.favorites} onClick={() => setD((x) => ({ ...x, favorites: !x.favorites }))}>Favoritas</Chip>
            {(Object.keys(WATCH_LABEL) as WatchState[]).map((w) => <Chip key={w} k={`fp-watch-${w}`} active={d.watch === w} onClick={() => toggle('watch', w)}>{movies && w === 'completed' ? 'Vistas' : WATCH_LABEL[w]}</Chip>)}
          </Group>
          <Group title="Década">
            {facets.decades.map((x) => <Chip key={x.decade} k={`fp-decade-${x.decade}`} active={d.decade === x.decade} onClick={() => setD((y) => ({ ...y, decade: y.decade === x.decade ? null : x.decade, year: null }))}>{x.decade}s · {x.count}</Chip>)}
          </Group>
          <Group title="Año">
            <Dropdown
              label="Cualquier año"
              focusKey="fp-year"
              value={[d.year === null ? '' : String(d.year)]}
              options={[{ key: '', label: 'Cualquier año' }, ...yearOptions.map((y) => ({ key: String(y.year), label: String(y.year), count: y.count }))]}
              onChange={([k]) => setD((y) => ({ ...y, year: k ? Number(k) : null, decade: k ? null : y.decade }))}
            />
          </Group>
          {facets.resolutions.length > 0 && (
            <Group title="Resolución">
              {facets.resolutions.map((r) => <Chip key={r.key} k={`fp-res-${r.key}`} active={d.resolution === r.key} onClick={() => toggle('resolution', r.key)}>{RESOLUTION_LABEL[r.key]} · {r.count}</Chip>)}
            </Group>
          )}
          {facets.durations.length > 0 && (
            <Group title="Duración">
              {facets.durations.map((x) => <Chip key={x.key} k={`fp-dur-${x.key}`} active={d.duration === x.key} onClick={() => toggle('duration', x.key)}>{DURATION_LABEL[x.key]} · {x.count}</Chip>)}
            </Group>
          )}
          <Group title="Biblioteca">
            <Chip k="fp-recent" active={d.recent} onClick={() => setD((x) => ({ ...x, recent: !x.recent }))}>{movies ? 'Agregadas recientemente' : 'Agregadas recientemente'}</Chip>
          </Group>
        </div>
        <footer className="grid grid-cols-2 gap-2 border-t border-white/10 px-6 py-4">
          <button type="button" data-focusable data-autofocus data-focus-key="filters-apply" onClick={() => onApply({ type: d.type, resolution: d.resolution, decade: d.decade, year: d.year, watch: d.watch, favorites: d.favorites, recent: d.recent, duration: d.duration })} className="btn btn-brand col-span-2 h-11 px-6">Aplicar filtros</button>
          <button type="button" data-focusable data-focus-key="filters-clear" onClick={() => setD((x) => ({ ...x, type: null, resolution: null, decade: null, year: null, watch: null, favorites: false, recent: false, duration: null }))} className="btn btn-secondary h-11 px-3">Limpiar filtros</button>
          <button type="button" data-focusable data-focus-key="filters-close" onClick={onClose} className="btn btn-secondary h-11 px-3">Cerrar</button>
        </footer>
      </div>
    </div>
  );
}
