import { Bookmark } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MovieCard } from '../components/MovieCard';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState, ErrorState, GridSkeleton } from '../components/States';
import { plural } from '../lib/format';
import { useFavorites } from '../state/favorites';
import { useLibrary } from '../state/LibraryContext';
import { GridPage, gridClass } from './PageShell';

type Kind = 'all' | 'series' | 'movies';
const TABS: Array<[Kind, string]> = [['all', 'Todo'], ['series', 'Series'], ['movies', 'Películas']];

/** Mi lista: favoritos de series y películas (mismo modelo; el ID de la película es su «seriesId»). */
export function MyListPage() {
  const { series, movies, status, error, reload } = useLibrary();
  const favs = useFavorites();
  const [kind, setKind] = useState<Kind>(() => (sessionStorage.getItem('novaplay:mylist-kind') as Kind | null) ?? 'all');
  if (status === 'loading') return <GridSkeleton />;
  if (status === 'error') return <ErrorState message={error ?? ''} onRetry={() => void reload()} />;
  const s = series.filter((x) => favs.includes(x.id));
  const m = movies.filter((x) => favs.includes(x.id));
  const total = s.length + m.length;
  const choose = (k: Kind) => { setKind(k); try { sessionStorage.setItem('novaplay:mylist-kind', k); } catch { /* sin sesión */ } };
  const showS = kind !== 'movies' ? s : [];
  const showM = kind !== 'series' ? m : [];
  const subtitle = total ? [s.length ? plural(s.length, 'serie', 'series') : null, m.length ? plural(m.length, 'película', 'películas') : null].filter(Boolean).join(' · ') : undefined;
  return (
    <GridPage title="Mi lista" subtitle={subtitle}>
      {total > 0 && s.length > 0 && m.length > 0 && (
        <div role="group" aria-label="Tipo de contenido" className="mt-5 flex gap-2">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={kind === k} data-focusable data-focus-key={`mylist-${k}`} onClick={() => choose(k)}
              className={`rounded-pill px-4 py-2 text-caption font-semibold transition-colors ${kind === k ? 'bg-flix text-white' : 'bg-white/[0.07] text-ink-300 hover:text-white'}`}>{label}</button>
          ))}
        </div>
      )}
      {total === 0 ? (
        <EmptyState icon={Bookmark} title="Tu lista está vacía" action={<Link to="/series" data-focusable data-autofocus className="btn btn-primary press">Explorar series</Link>}>
          Pulsa <strong className="text-white">+</strong> en cualquier serie o película para guardarla aquí y encontrarla rápido.
        </EmptyState>
      ) : (
        <div className={gridClass}>
          {showS.map((x) => <SeriesCard key={x.id} series={x} className="w-full" />)}
          {showM.map((x) => <MovieCard key={x.id} movie={x} className="w-full" />)}
        </div>
      )}
    </GridPage>
  );
}
