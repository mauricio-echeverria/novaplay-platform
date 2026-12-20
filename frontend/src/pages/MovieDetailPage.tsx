import { motion } from 'framer-motion';
import { PlayLink } from '../components/connect/PlayLink';
import { CastButton } from '../components/connect/CastButton';
import { Check, Play, RotateCcw } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Artwork } from '../components/Artwork';
import { FavoriteButton } from '../components/FavoriteButton';
import { DetailSkeleton, ErrorState } from '../components/States';
import { useAmbientColor } from '../lib/ambient';
import { apiUrl } from '../lib/api';
import { formatDuration } from '../lib/format';
import { movieAsSeries } from '../lib/movies';
import { useLibrary } from '../state/LibraryContext';
import { progressAction, useProfileStore } from '../state/profile';
import { fraction, isInProgress, useProgressMap } from '../state/progress';
import { PageShell } from './PageShell';

const LANG: Record<string, string> = { spa: 'Español', es: 'Español', jpn: 'Japonés', ja: 'Japonés', eng: 'Inglés', en: 'Inglés', por: 'Portugués', fre: 'Francés', fra: 'Francés', ger: 'Alemán', deu: 'Alemán', ita: 'Italiano', kor: 'Coreano', chi: 'Chino', zho: 'Chino' };
const lang = (c: string | null) => (c && LANG[c.toLowerCase()]) || null;

/** Detalle de película: sin temporadas ni episodios. El medio se reproduce con el mismo reproductor (/watch/:mediaId). */
export function MovieDetailPage() {
  const { id = '' } = useParams();
  const { movies, status, error, reload } = useLibrary();
  const progress = useProgressMap();
  const { phase } = useProfileStore();
  const movie = movies.find((m) => m.id === id);
  const view = useMemo(() => (movie ? movieAsSeries(movie) : null), [movie]);
  const ambient = useAmbientColor(movie?.backdropUrl ? apiUrl(movie.backdropUrl) : movie?.posterUrl ? apiUrl(movie.posterUrl) : null);

  if (status === 'loading') return <DetailSkeleton />;
  if (status === 'error' && !movie) return <ErrorState message={error ?? ''} onRetry={() => void reload()} />;
  if (!movie || !view) return <ErrorState message="Esta película ya no está en la biblioteca." />;

  const entry = progress[movie.mediaId];
  const inProgress = !!entry && isInProgress(entry);
  const watched = !!entry?.completed;
  const pct = entry && inProgress ? Math.round(fraction(entry) * 100) : 0;
  const remaining = entry && inProgress ? Math.max(0, entry.duration - entry.position) : 0;
  const audio = [...new Set((movie.media?.audioTracks ?? []).map((t) => lang(t.language)).filter(Boolean))] as string[];
  const subs = [...new Set((movie.media?.subtitleTracks ?? []).map((t) => lang(t.language)).filter(Boolean))] as string[];
  const meta = [movie.year ? String(movie.year) : null, formatDuration(movie.durationSeconds), ...movie.genres.slice(0, 3), movie.contentRating ?? null].filter(Boolean) as string[];
  const facts = [
    movie.director && { label: 'Dirección', value: movie.director },
    movie.studio && { label: 'Estudio', value: movie.studio },
    movie.country && { label: 'País', value: movie.country },
    audio.length > 0 && { label: 'Audio', value: audio.join(', ') },
    subs.length > 0 && { label: 'Subtítulos', value: subs.join(', ') },
  ].filter(Boolean) as Array<{ label: string; value: string }>;
  const act = (a: 'restart' | 'watched' | 'unwatched') => void progressAction(movie.mediaId, a).catch(() => undefined);
  const btn = 'btn btn-secondary press';

  return (
    <PageShell>
      <main style={{ ['--ambient' as string]: ambient }}>
        <section data-scroll-top className="relative isolate overflow-hidden">
          <div className="relative h-[min(70vh,40rem)] min-h-[28rem] md:h-[min(86vh,60rem)] md:min-h-[34rem]">
            <motion.div className="absolute inset-0" initial={{ opacity: 0, scale: 1.03 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.8 }}>
              <Artwork series={view} kind="backdrop" eager position="72% 30%" />
            </motion.div>
            <div className="absolute inset-0" style={{ background: 'radial-gradient(70% 90% at 8% 100%, rgb(var(--ambient) / 0.42), transparent 70%)' }} />
            <div className="scrim-left absolute inset-0 hidden md:block" />
            <div className="scrim-bottom absolute inset-0" />
            <div className="scrim-top absolute inset-x-0 top-0 h-40" />
          </div>
          <div className="absolute inset-x-0 bottom-0 flex items-end gap-[3vw] px-page pb-6 md:bottom-[8%] md:pb-0">
            {movie.backdropUrl && (
              <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="hidden w-[12rem] shrink-0 lg:block tv:w-[14rem]">
                <div className="relative aspect-[2/3] w-full overflow-hidden rounded-card shadow-lift ring-1 ring-white/10"><Artwork series={view} kind="poster" eager /></div>
              </motion.div>
            )}
            <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.08 }} className="min-w-0 max-w-[46rem]">
              <p className="eyebrow text-flix-300">Película</p>
              <h1 className="mt-1 font-display text-hero drop-shadow-[0_0.25rem_1.5rem_rgba(0,0,0,0.55)]">{movie.logoUrl ? <img src={apiUrl(movie.logoUrl)} alt={movie.title} className="max-h-[8rem] max-w-full object-contain object-left" draggable={false} /> : movie.title}</h1>
              {movie.originalTitle && <p className="mt-1 text-body text-ink-300">{movie.originalTitle}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.95rem] font-medium text-ink-200 md:text-lead">
                {meta.map((m, i) => (
                  <span key={m} className="flex items-center gap-3">{i > 0 && <span className="h-1 w-1 rounded-full bg-ink-400" />}{m}</span>
                ))}
                {movie.resolution !== 'unknown' && <span className="chip chip-outline">{movie.resolution}</span>}
              </div>
              {movie.description && <p className="mt-4 line-clamp-5 max-w-[40rem] text-body text-ink-200 md:text-lead">{movie.description}</p>}
              {facts.length > 0 && (
                <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-caption text-ink-300">
                  {facts.map((f) => (<div key={f.label} className="flex gap-1.5"><dt className="text-ink-400">{f.label}</dt><dd className="font-medium text-ink-100">{f.value}</dd></div>))}
                </dl>
              )}
              {!movie.available && <p className="mt-4 rounded-card bg-warn/15 px-4 py-2 text-caption text-warn">El archivo de esta película está vacío o no disponible.</p>}
              <div className="mt-6 flex flex-wrap items-center gap-3">
                {movie.available && (
                  <PlayLink to={`/watch/${movie.mediaId}`} data-focusable data-autofocus data-focus-key="movie-play" className="btn btn-brand press relative flex-1 overflow-hidden md:flex-none md:px-8">
                    <Play className="fill-current" /> {inProgress ? `Continuar · quedan ${Math.max(1, Math.round(remaining / 60))} min` : watched ? 'Ver de nuevo' : 'Reproducir'}
                    {pct > 0 && <span className="absolute inset-x-0 bottom-0 h-[0.2rem] bg-black/25" aria-hidden="true"><span className="block h-full bg-white/90" style={{ width: `${pct}%` }} /></span>}
                  </PlayLink>
                )}
                <FavoriteButton seriesId={movie.id} focusKey="movie-fav" />
                {movie.available && <CastButton episodeId={movie.mediaId} />}
                {phase === 'active' && (
                  <>
                    {inProgress && <button type="button" data-focusable data-focus-key="movie-restart" onClick={() => act('restart')} className={btn}><RotateCcw /> Reiniciar</button>}
                    <button type="button" data-focusable data-focus-key="movie-watched" aria-pressed={watched} onClick={() => act(watched ? 'unwatched' : 'watched')} className={btn}>
                      <Check className={watched ? 'text-ok' : ''} /> {watched ? 'Vista' : 'Marcar vista'}
                    </button>
                  </>
                )}
              </div>
              <p className="mt-3 text-caption text-ink-400" aria-live="polite">{watched ? 'Ya la viste.' : inProgress ? `Vas por el ${pct} %.` : 'Pendiente de ver.'}{movie.alternateCount > 0 ? ` · ${movie.alternateCount} versión alternativa conservada` : ''}</p>
            </motion.div>
          </div>
        </section>
      </main>
    </PageShell>
  );
}
