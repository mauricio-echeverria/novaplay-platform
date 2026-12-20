import { SearchX, SlidersHorizontal, X } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState, ErrorState, GridSkeleton } from '../components/States';
import { Welcome } from '../components/Welcome';
import { Dropdown } from '../components/Dropdown';
import { FiltersPanel } from '../components/FiltersPanel';
import { activityBySeries, advancedCount, applyFilters, buildFacets, filtersFromParams, filtersToParams, hasActiveFilters, type Filters, type SortKey } from '../lib/discovery';
import { plural } from '../lib/format';
import { movieAsSeries } from '../lib/movies';
import { MovieCard } from '../components/MovieCard';
import { useLibrary } from '../state/LibraryContext';
import { useFavorites } from '../state/favorites';
import { useProgressMap } from '../state/progress';
import { GridPage, gridClass } from './PageShell';

const SORT_LABEL: Record<SortKey, string> = { az: 'A–Z', za: 'Z–A', recent: 'Incorporadas', year: 'Año', episodes: 'Episodios', played: 'Última reproducción', duration: 'Duración' };
const SORTS = { series: ['az', 'za', 'recent', 'year', 'episodes', 'played'], movies: ['az', 'za', 'recent', 'year', 'duration', 'played'] } as const;

/** Catálogo con tres controles visibles (Géneros · Filtros · Orden). `kind="movies"` reutiliza exactamente la misma lógica para /movies. */
export function SeriesListPage({ kind = 'series' }: { kind?: 'series' | 'movies' }) {
  const lib = useLibrary();
  const { status, error, reload } = lib;
  const isMovies = kind === 'movies';
  const series = useMemo(() => (isMovies ? lib.movies.map(movieAsSeries) : lib.series), [isMovies, lib.movies, lib.series]);
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const favorites = useFavorites();
  const progress = useProgressMap();
  const facets = useMemo(() => buildFacets(series), [series]);
  const activity = useMemo(() => activityBySeries(series, progress), [series, progress]);
  const shown = useMemo(() => applyFilters(series, filters, { favorites: new Set(favorites), activity }), [series, filters, favorites, activity]);

  const [panel, setPanel] = useState(false);
  const filtersBtn = useRef<HTMLButtonElement>(null);
  // Al cerrar el panel el foco vuelve al botón «Filtros».
  const closePanel = useCallback(() => {
    setPanel(false);
    window.requestAnimationFrame(() => filtersBtn.current?.focus({ preventScroll: true }));
  }, []);
  // Los filtros viven en la URL: al entrar en una serie y volver atrás se conservan.
  const set = (patch: Partial<Filters>) => setParams(filtersToParams({ ...filters, ...patch }), { replace: true });

  if (status === 'loading') return <GridSkeleton />;
  if (status === 'error') return <ErrorState message={error ?? ''} onRetry={() => void reload()} />;
  if (series.length === 0) return isMovies ? <GridPage title="Películas"><EmptyState icon={SearchX} title="Aún no hay películas">Copia archivos de vídeo en <strong className="text-white">media/peliculas</strong> y se incorporarán solos.</EmptyState></GridPage> : <Welcome />;
  const active = hasActiveFilters(filters);
  const nAdv = advancedCount(filters);
  const total = isMovies ? plural(series.length, 'película', 'películas') : plural(series.length, 'serie', 'series');
  return (
    <GridPage title={isMovies ? 'Películas' : 'Series'} subtitle={active ? `${plural(shown.length, 'resultado', 'resultados')} de ${total}` : isMovies ? total : `${total} · ${plural(series.reduce((n, s) => n + s.episodeCount, 0), 'episodio', 'episodios')}`}>
      <section aria-label="Filtros" className="mt-5 flex flex-wrap items-center gap-2 sm:gap-3">
        {facets.genres.length > 0 && (
          <Dropdown
            label="Géneros"
            focusKey="f-genres"
            multi
            value={filters.genres}
            options={facets.genres.map((g) => ({ key: g.name, label: g.name, count: g.count }))}
            onChange={(genres) => set({ genres })}
          />
        )}
        <button
          ref={filtersBtn}
          type="button"
          data-focusable
          data-focus-key="f-open"
          aria-haspopup="dialog"
          onClick={() => setPanel(true)}
          className={`inline-flex h-10 items-center gap-2 rounded-pill px-4 text-caption font-semibold transition-colors ${nAdv ? 'bg-flix/25 text-white ring-1 ring-flix-400' : 'bg-white/[0.07] text-ink-100 hover:bg-white/[0.12]'}`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filtros
          {nAdv > 0 && <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-flix px-1.5 text-micro font-bold text-white" aria-label={`${nAdv} filtros activos`}>{nAdv}</span>}
        </button>
        {active && (
          <button type="button" data-focusable data-focus-key="f-clear" onClick={() => setParams(new URLSearchParams(filters.sort !== 'az' ? { orden: filters.sort } : {}), { replace: true })} className="inline-flex h-10 items-center gap-1 rounded-pill px-3 text-caption text-ink-300 hover:text-white">
            <X className="h-4 w-4" /> Limpiar
          </button>
        )}
        <div className="ml-auto">
          <Dropdown
            label="Ordenar"
            focusKey="f-sort"
            align="right"
            value={[filters.sort]}
            options={([...SORTS[kind]] as SortKey[]).map((k) => ({ key: k, label: SORT_LABEL[k] }))}
            onChange={([k]) => set({ sort: k as SortKey })}
            icon={<span className="text-ink-400">Orden:</span>}
          />
        </div>
      </section>
      {panel && (
        <FiltersPanel
          filters={filters}
          facets={facets}
          movies={isMovies}
          onApply={(patch) => { set(patch); closePanel(); }}
          onClose={closePanel}
        />
      )}
      {shown.length === 0 ? (
        <div className="mt-10"><EmptyState icon={SearchX} title={isMovies ? 'Ninguna película coincide' : 'Ninguna serie coincide'}>Prueba con menos filtros.</EmptyState></div>
      ) : (
        <div className={gridClass}>
          {shown.map((s) => <div key={s.id}>{isMovies ? <MovieCard movie={lib.movies.find((m) => m.id === s.id)!} className="w-full" /> : <SeriesCard series={s} className="w-full" />}</div>)}
        </div>
      )}
    </GridPage>
  );
}
