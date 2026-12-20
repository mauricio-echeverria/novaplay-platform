import { SearchX, Search } from 'lucide-react';
import { PlayLink } from '../components/connect/PlayLink';
import { CastButton } from '../components/connect/CastButton';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EpisodeThumb } from '../components/EpisodeThumb';
import { SeriesCard } from '../components/SeriesCard';
import { EmptyState } from '../components/States';
import { api } from '../lib/api';
import { normalizeText, plural } from '../lib/format';
import { searchHaystack } from '../lib/seriesMeta';
import { movieHaystack } from '../lib/movies';
import { MovieCard } from '../components/MovieCard';
import { useLibrary } from '../state/LibraryContext';
import type { EpisodeSearchHit } from '../types/api';
import { GridPage, gridClass } from './PageShell';

export function SearchPage() {
  const { series, movies } = useLibrary();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';

  const results = useMemo(() => {
    const needle = normalizeText(q.trim());
    if (!needle) return [];
    return series.filter((s) => searchHaystack(s).includes(needle));
  }, [q, series]);

  const movieResults = useMemo(() => {
    const needle = normalizeText(q.trim());
    return needle ? movies.filter((m) => normalizeText(movieHaystack(m)).includes(needle)) : [];
  }, [q, movies]);

  // Episodios: búsqueda local en el servidor (títulos reales); se pide con una pequeña espera y se cancela al seguir escribiendo.
  const [episodes, setEpisodes] = useState<EpisodeSearchHit[]>([]);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setEpisodes([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      api.searchEpisodes(term, ctrl.signal).then(setEpisodes).catch(() => undefined);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  const total = results.length + episodes.length + movieResults.length;

  return (
    <GridPage title="Buscar">
      <div className="relative mt-6 max-w-[48rem]">
        <Search className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-ink-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
          placeholder="Busca series, películas, géneros o episodios…"
          aria-label="Buscar series, películas y episodios"
          autoFocus
          data-focusable
          data-autofocus
          data-focus-key="search-input"
          enterKeyHint="search"
          autoComplete="off"
          className="h-[3.75rem] w-full rounded-pill bg-white/[0.07] pl-14 pr-6 text-lead text-white outline-none transition-colors placeholder:text-ink-400 focus:bg-white/[0.11]"
        />
      </div>
      {q.trim() === '' ? (
        <p className="mt-6 text-caption text-ink-400">Busca por título (también el original), género, título de episodio o referencia (S01E07, «hunter 7», «solo leveling temporada 2») entre {plural(series.length, 'serie', 'series')}{movies.length > 0 ? ` y ${plural(movies.length, 'película', 'películas')}` : ''} de tu biblioteca (también por director o estudio).</p>
      ) : total === 0 ? (
        <EmptyState icon={SearchX} title={`Sin resultados para «${q.trim()}»`}>
          Revisa la ortografía o prueba con otra palabra del título.
        </EmptyState>
      ) : (
        <>
          {results.length > 0 && (
            <>
              <h2 className="eyebrow mt-6">Series · {results.length}</h2>
              <div className={gridClass.replace('mt-8', 'mt-3')}>{results.map((s) => <SeriesCard key={s.id} series={s} className="w-full" />)}</div>
            </>
          )}
          {movieResults.length > 0 && (
            <>
              <h2 className="eyebrow mt-8">Películas · {movieResults.length}</h2>
              <div className={gridClass.replace('mt-8', 'mt-3')}>{movieResults.map((m) => <MovieCard key={m.id} movie={m} className="w-full" />)}</div>
            </>
          )}
          {episodes.length > 0 && (
            <>
              <h2 className="eyebrow mt-8">Episodios · {episodes.length} <span className="hidden normal-case text-ink-400 md:inline">(Enter reproduce · «Ver serie» abre el detalle)</span></h2>
              <ul className="mt-3 grid gap-2 md:grid-cols-2">
                {episodes.map((e) => (
                  <li key={e.episodeId} className="flex min-w-0 flex-col sm:flex-row sm:items-center sm:gap-1">
                    <PlayLink
                      to={`/watch/${e.episodeId}`}
                      data-focusable
                      data-focus-key={`search-ep-${e.episodeId}`}
                      className="group press flex min-w-0 flex-1 items-center gap-4 rounded-card p-2 transition-colors duration-fast hover:bg-white/[0.05] [.using-keys_&:focus]:bg-white/[0.07]"
                    >
                      <span className="relative aspect-video w-[8rem] shrink-0 overflow-hidden rounded-[0.6rem] bg-ink-800 shadow-card sm:w-[10rem]">
                        <EpisodeThumb url={e.thumbnailUrl} number={e.number} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="eyebrow block truncate text-ink-400">{e.seriesName} · {e.season === 0 ? `Especial ${e.number}` : `T${e.season} · E${e.number}`}</span>
                        <span className="mt-1 line-clamp-2 block text-body font-semibold leading-snug text-white">{e.title}</span>
                        {e.description && <span className="mt-1 line-clamp-2 block text-caption leading-snug text-ink-300">{e.description}</span>}
                      </span>
                    </PlayLink>
                    <Link to={`/series/${e.seriesId}`} data-focusable data-focus-key={`search-serie-${e.episodeId}`} aria-label={`Ver la serie ${e.seriesName}`} className="btn btn-quiet -mt-1 mb-1 h-9 shrink-0 self-end px-3 text-caption sm:m-0 sm:h-10 sm:self-auto">Ver serie</Link>
                    <CastButton episodeId={e.episodeId} className="btn btn-quiet h-9 shrink-0 self-end px-3 text-caption sm:h-10 sm:self-auto" />
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </GridPage>
  );
}
