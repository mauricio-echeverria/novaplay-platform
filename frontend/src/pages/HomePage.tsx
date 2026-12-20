import { useMemo } from 'react';
import { CollectionCard } from '../components/CollectionCard';
import { ContinueCard } from '../components/ContinueCard';
import { Hero } from '../components/Hero';
import { Row } from '../components/Row';
import { SeriesCard } from '../components/SeriesCard';
import { ErrorState, HomeSkeleton, LibraryFooter } from '../components/States';
import { Welcome } from '../components/Welcome';
import { activityBySeries } from '../lib/discovery';
import { buildHomeRows } from '../lib/homeRows';
import { pickFeatured } from '../lib/rotation';
import { useFavorites } from '../state/favorites';
import { useLibrary } from '../state/LibraryContext';
import { continueWatching, useProgressMap } from '../state/progress';
import { MovieCard } from '../components/MovieCard';
import { movieAsSeries } from '../lib/movies';
import { PageShell } from './PageShell';

const CARD = 'w-[8.75rem] sm:w-[10.5rem] lg:w-[11.5rem]';
/** Hasta este número de series, la biblioteca se presenta con tarjetas panorámicas grandes (no pósters diminutos). */
const SMALL_LIBRARY = 4;
const RECENT_LIMIT = 15;

/**
 * Secciones adaptativas: solo aparecen si tienen contenido real y no repiten lo mismo.
 * 1–4 series: "Tu colección" panorámica. Más: carruseles de pósters (recientes, Mi lista, todas).
 */
export function HomePage() {
  const { series, movies, stats, status, error, reload } = useLibrary();
  const progress = useProgressMap();
  const favorites = useFavorites();

  const recent = useMemo(() => [...series].sort((a, b) => b.addedAt - a.addedAt), [series]);
  const movieViews = useMemo(() => movies.map(movieAsSeries), [movies]);
  // Destacado: series y películas juntas (las más recientes con backdrop real), sin favorecer a un tipo.
  const featured = useMemo(() => pickFeatured([...series, ...movieViews]), [series, movieViews]);
  const continues = useMemo(() => continueWatching(progress, new Set([...series.map((s) => s.id), ...movies.map((m) => m.id)])), [progress, series, movies]);
  const recentMovies = useMemo(() => [...movies].sort((a, b) => b.addedAt - a.addedAt), [movies]);
  // «Películas recomendadas»: sin comenzar y con géneros en común con lo que el perfil vio o guardó (no se inventa nada).
  const recommendedMovies = useMemo(() => {
    const liked = new Set(movies.filter((m) => favorites.includes(m.id) || progress[m.mediaId]?.completed).flatMap((m) => m.genres));
    if (liked.size === 0) return [];
    return movies.filter((m) => !progress[m.mediaId] && m.genres.some((g) => liked.has(g)));
  }, [movies, favorites, progress]);
  const myList = useMemo(() => series.filter((s) => favorites.includes(s.id)), [series, favorites]);
  const activity = useMemo(() => activityBySeries(series, progress), [series, progress]);
  const rows = useMemo(() => buildHomeRows(series, { favorites: new Set(favorites), activity }), [series, favorites, activity]);
  const alphabetical = useMemo(() => [...series].sort((a, b) => a.name.localeCompare(b.name, 'es')), [series]);

  if (status === 'loading') return <HomeSkeleton />;
  if (status === 'error') return <ErrorState message={error ?? 'No se pudo cargar la biblioteca.'} onRetry={() => void reload()} />;
  if ((series.length === 0 && movies.length === 0) || featured.length === 0) return <Welcome />;

  const small = series.length <= SMALL_LIBRARY;
  const seriesById = new Map<string, (typeof series)[number]>([...series, ...movieViews].map((s) => [s.id, s]));

  return (
    <PageShell>
      <main>
        <Hero items={featured} />
        <div className="relative z-10 -mt-2 pt-2 md:-mt-[7vh]">
          {continues.length > 0 && (
            <Row title="Continuar viendo">
              {continues.map((e) => {
                const s = seriesById.get(e.seriesId);
                return s ? <ContinueCard key={e.episodeId} entry={e} series={s} /> : null;
              })}
            </Row>
          )}

          {recommendedMovies.length > 0 && (
            <Row title="Películas recomendadas" seeAll="/movies">
              {recommendedMovies.map((m) => <MovieCard key={m.id} movie={m} className={CARD} />)}
            </Row>
          )}
          {small ? (
            <section className="mt-4 px-page pb-4" aria-label="Tu colección">
              <div className="flex items-baseline gap-3">
                <h2 className="section-title">Tu colección</h2>
                <span className="text-caption text-ink-400">{series.length}</span>
              </div>
              <div
                data-row
                className={`mt-4 grid gap-[clamp(0.75rem,1.4vw,1.75rem)] ${series.length === 1 ? 'md:max-w-[50%]' : 'sm:grid-cols-2'} ${series.length >= 3 ? 'lg:grid-cols-3' : ''}`}
              >
                {alphabetical.map((s) => <CollectionCard key={s.id} series={s} />)}
              </div>
            </section>
          ) : (
            <>
              {rows.filter((r) => r.key === 'in-progress' || r.key === 'recommended').map((r) => (
                <Row key={r.key} title={r.title} seeAll={r.seeAll}>
                  {r.series.map((s) => <SeriesCard key={s.id} series={s} className={CARD} note={r.reasons?.get(s.id)} />)}
                </Row>
              ))}
              <Row title="Agregadas recientemente" seeAll="/series">
                {recent.slice(0, RECENT_LIMIT).map((s) => <SeriesCard key={s.id} series={s} className={CARD} />)}
              </Row>
              {rows.filter((r) => r.key !== 'in-progress' && r.key !== 'recommended').map((r) => (
                <Row key={r.key} title={r.title} seeAll={r.seeAll}>
                  {r.series.map((s) => <SeriesCard key={s.id} series={s} className={CARD} />)}
                </Row>
              ))}
              {myList.length > 0 && myList.length < series.length && (
                <Row title="Mi lista" count={myList.length} seeAll="/my-list">
                  {myList.map((s) => <SeriesCard key={s.id} series={s} className={CARD} />)}
                </Row>
              )}
              {series.length > RECENT_LIMIT && (
                <Row title="Todas las series" count={series.length} seeAll="/series">
                  {alphabetical.map((s) => <SeriesCard key={s.id} series={s} className={CARD} />)}
                </Row>
              )}
            </>
          )}
          {movies.length > 0 && (
            <Row title="Películas agregadas recientemente" count={movies.length} seeAll="/movies">
              {recentMovies.slice(0, RECENT_LIMIT).map((m) => <MovieCard key={m.id} movie={m} className={CARD} />)}
            </Row>
          )}
          {small && myList.length > 0 && myList.length < series.length && (
            <Row title="Mi lista" count={myList.length} seeAll="/my-list">
              {myList.map((s) => <SeriesCard key={s.id} series={s} className={CARD} />)}
            </Row>
          )}
        </div>
        {stats && <LibraryFooter seriesCount={stats.seriesCount} episodeCount={stats.episodeCount} pending={stats.pendingJobs} />}
      </main>
    </PageShell>
  );
}
