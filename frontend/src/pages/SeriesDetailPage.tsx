import { motion } from 'framer-motion';
import { PlayLink } from '../components/connect/PlayLink';
import { CastButton } from '../components/connect/CastButton';
import { Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Artwork } from '../components/Artwork';
import { EpisodeCard } from '../components/EpisodeCard';
import { FavoriteButton } from '../components/FavoriteButton';
import { SeasonSelector } from '../components/SeasonSelector';
import { DetailSkeleton, ErrorState } from '../components/States';
import { useAmbientColor } from '../lib/ambient';
import { ApiError, api, apiUrl } from '../lib/api';
import { plural } from '../lib/format';
import { allEpisodes, dominantResolution, orderSeasons, seriesFacts, summaryParts } from '../lib/seriesMeta';
import { useLibrary } from '../state/LibraryContext';
import { EPISODE_FILTER_LABEL } from '../lib/episodeLabels';
import { filterEpisodes, nextPending, seasonProgress, type EpisodeFilter } from '../lib/episodeView';
import { progressAction, useProfileStore } from '../state/profile';
import { fraction, getProgress, pickPlayTarget, useProgressMap } from '../state/progress';
import type { SeriesDetailDto } from '../types/api';
import { PageShell } from './PageShell';

export function SeriesDetailPage() {
  const { id = '' } = useParams();
  const { stats } = useLibrary();
  const progress = useProgressMap();
  const [series, setSeries] = useState<SeriesDetailDto | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  // La temporada elegida se recuerda durante la sesión: al volver del reproductor se ve la misma lista (y se restaura el foco).
  const seasonKey = `homeflix:season:${id}`;
  const readSeason = () => {
    try {
      const v = sessionStorage.getItem(seasonKey);
      return v === null ? null : Number(v);
    } catch {
      return null;
    }
  };
  const [seasonNumber, setSeasonState] = useState<number | null>(readSeason);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setSeasonState(readSeason()), [id]);
  const setSeasonNumber = (n: number | null | ((cur: number | null) => number | null)) =>
    setSeasonState((cur) => {
      const next = typeof n === 'function' ? n(cur) : n;
      try {
        if (next === null) sessionStorage.removeItem(seasonKey);
        else sessionStorage.setItem(seasonKey, String(next));
      } catch {
        /* sin almacenamiento de sesión */
      }
      return next;
    });
  const [attempt, setAttempt] = useState(0);

  // Se recarga si cambia el id o si la biblioteca fue reescaneada (lastScanAt).
  useEffect(() => {
    let cancelled = false;
    api
      .getSeries(id)
      .then((d) => {
        if (cancelled) return;
        setSeries(d);
        setError(null);
        setSeasonNumber((cur) => (cur !== null && d.seasons.some((s) => s.number === cur) ? cur : null));
      })
      .catch((e: ApiError) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
  }, [id, stats?.lastScanAt, attempt]);

  const { phase } = useProfileStore();
  const [epText, setEpText] = useState('');
  const [epFilter, setEpFilter] = useState<EpisodeFilter>('all');
  const episodes = useMemo(() => allEpisodes(series), [series]);
  // Orden de reproducción: regulares primero (las especiales al final, como en el selector).
  const playOrder = useMemo(() => (series ? orderSeasons(series.seasons).flatMap((s) => s.episodes) : []), [series]);
  const target = useMemo(() => pickPlayTarget(playOrder, progress), [playOrder, progress]);
  const ambient = useAmbientColor(series?.backdropUrl ? apiUrl(series.backdropUrl) : series?.posterUrl ? apiUrl(series.posterUrl) : null);

  if (error && !series) {
    return error.status === 404 ? (
      <ErrorState message="Esta serie ya no está en la biblioteca." />
    ) : (
      <ErrorState message={error.message} onRetry={() => setAttempt((n) => n + 1)} />
    );
  }
  if (!series) return <DetailSkeleton />;

  const seasons = orderSeasons(series.seasons);
  // Por defecto: la temporada del episodio a reproducir; si no, la primera regular.
  const targetSeason = episodes.find((e) => e.id === target?.episodeId)?.season;
  const activeNumber = seasonNumber ?? targetSeason ?? seasons[0]?.number ?? 1;
  const season = seasons.find((s) => s.number === activeNumber) ?? seasons[0];
  const resolution = dominantResolution(episodes);
  const facts = seriesFacts(series);
  const overall = seasonProgress(playOrder.filter((e) => e.season > 0), progress);
  const meta = [series.year ? String(series.year) : null, ...summaryParts(series.seasons), ...series.genres.slice(0, 3), overall.watched > 0 ? `${overall.watched} de ${overall.available} vistos (${overall.pct} %)` : null].filter(Boolean) as string[];
  const targetEntry = target ? getProgress(target.episodeId) : undefined;
  const targetPct = targetEntry && !targetEntry.completed ? Math.round(fraction(targetEntry) * 100) : 0;
  const hasBackdrop = !!series.backdropUrl;

  return (
    <PageShell>
      <main style={{ ['--ambient' as string]: ambient }}>
        <section data-scroll-top className="relative isolate overflow-hidden">
          <div className="relative h-[min(62vh,34rem)] min-h-[24rem] md:h-[min(80vh,58rem)] md:min-h-[32rem]">
            <motion.div className="absolute inset-0" initial={{ opacity: 0, scale: 1.03 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.8 }}>
              <Artwork series={series} kind="backdrop" eager position="72% 30%" />
            </motion.div>
            <div className="absolute inset-0" style={{ background: 'radial-gradient(70% 90% at 8% 100%, rgb(var(--ambient) / 0.42), transparent 70%)' }} />
            <div className="scrim-left absolute inset-0 hidden md:block" />
            <div className="scrim-bottom absolute inset-0" />
            <div className="scrim-top absolute inset-x-0 top-0 h-40" />
          </div>

          <div className="absolute inset-x-0 bottom-0 flex items-end gap-[3vw] px-page pb-6 md:bottom-[8%] md:pb-0">
            {/* El póster solo aporta cuando el fondo es otra imagen (panorámica); si no, sería la misma imagen dos veces. */}
            {hasBackdrop && (
              <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="hidden w-[12rem] shrink-0 lg:block tv:w-[13rem]">
                <div className="relative aspect-[2/3] w-full overflow-hidden rounded-card shadow-lift ring-1 ring-white/10">
                  <Artwork series={series} kind="poster" eager />
                </div>
              </motion.div>
            )}
            <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.08 }} className="min-w-0 max-w-[46rem]">
              <h1 className="font-display text-hero drop-shadow-[0_0.25rem_1.5rem_rgba(0,0,0,0.55)]">
                {series.logoUrl ? <img src={apiUrl(series.logoUrl)} alt={series.name} className="max-h-[8rem] max-w-full object-contain object-left" draggable={false} /> : series.name}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.95rem] font-medium text-ink-200 md:text-lead">
                {meta.map((m, i) => (
                  <span key={m} className="flex items-center gap-3">
                    {i > 0 && <span className="h-1 w-1 rounded-full bg-ink-400" />}
                    {m}
                  </span>
                ))}
                {resolution && <span className="chip chip-outline">{resolution}</span>}
              </div>
              {series.description && <p className="mt-4 line-clamp-4 max-w-[40rem] text-body text-ink-200 md:text-lead">{series.description}</p>}
              {facts.length > 0 && (
                <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-caption text-ink-300">
                  {facts.map((f) => (
                    <div key={f.label} className="flex gap-1.5">
                      <dt className="text-ink-400">{f.label}</dt>
                      <dd className="font-medium text-ink-100">{f.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="mt-6 flex items-center gap-3">
                {target && (
                  <PlayLink to={`/watch/${target.episodeId}`} data-focusable data-autofocus data-focus-key="detail-play" className="btn btn-brand press relative flex-1 overflow-hidden md:flex-none md:px-8">
                    <Play className="fill-current" /> {target.label}
                    {targetPct > 0 && (
                      <span className="absolute inset-x-0 bottom-0 h-[0.2rem] bg-black/25" aria-hidden="true">
                        <span className="block h-full bg-white/90" style={{ width: `${targetPct}%` }} />
                      </span>
                    )}
                  </PlayLink>
                )}
                <FavoriteButton seriesId={series.id} focusKey="detail-fav" />
                {target && <CastButton episodeId={target.episodeId} />}
              </div>
            </motion.div>
          </div>
        </section>

        <section className="relative px-page pb-16 pt-6 md:pt-10" aria-label="Episodios">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <h2 className="section-title">
              {seasons.length > 1 ? 'Episodios' : season?.number === 0 ? 'Especiales' : season?.name}
              {seasons.length <= 1 && <span className="ml-3 text-body font-medium text-ink-400">{plural(season?.episodeCount ?? 0, 'episodio', 'episodios')}</span>}
            </h2>
          </div>
          {seasons.length > 1 && (
            <div className="mt-3">
              <SeasonSelector seasons={seasons} active={season?.number ?? 1} onSelect={setSeasonNumber} />
            </div>
          )}
          {season && (() => {
            const sp = seasonProgress(season.episodes, progress);
            const next = nextPending(season.episodes, progress);
            return (
              <div className="mt-4 space-y-3">
                <p className="text-caption text-ink-300" aria-live="polite">
                  {sp.watched} de {sp.available} episodios vistos · {sp.pct} % completado
                  {sp.inProgress > 0 && ` · ${sp.inProgress} en progreso`}
                  {sp.unavailable > 0 && ` · ${sp.unavailable} no disponible${sp.unavailable === 1 ? '' : 's'}`}
                </p>
                <div className="h-1 max-w-[24rem] overflow-hidden rounded-full bg-white/10" aria-hidden="true"><div className="h-full bg-flix" style={{ width: `${sp.pct}%` }} /></div>
                <div className="flex flex-wrap items-center gap-2">
                  {season.episodes.length > 12 && (
                    <input type="search" value={epText} onChange={(e) => setEpText(e.target.value)} placeholder="Buscar: 7, s1e7 o título" aria-label="Buscar episodio" data-focusable data-focus-key="ep-search" className="w-56 rounded-pill bg-white/[0.06] px-4 py-1.5 text-caption text-white placeholder:text-ink-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-flix-400" />
                  )}
                  {(Object.keys(EPISODE_FILTER_LABEL) as EpisodeFilter[]).map((f) => (
                    <button key={f} type="button" aria-pressed={epFilter === f} data-focusable data-focus-key={`ep-filter-${f}`} onClick={() => setEpFilter(f)} className={`whitespace-nowrap rounded-pill px-4 py-1.5 text-caption font-semibold ${epFilter === f ? 'bg-flix text-white' : 'bg-white/[0.06] text-ink-300 hover:text-white'}`}>{EPISODE_FILTER_LABEL[f]}</button>
                  ))}
                  {next && <PlayLink to={`/watch/${next.id}`} data-focusable data-focus-key="ep-next-pending" className="ml-auto inline-flex items-center gap-1 rounded-pill bg-white/[0.06] px-4 py-1.5 text-caption font-semibold text-white hover:bg-white/10"><Play className="h-4 w-4 fill-current" /> Siguiente pendiente: E{next.number}</PlayLink>}
                </div>
              </div>
            );
          })()}
          <motion.ol
            key={season?.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1 xl:grid-cols-2"
          >
            {(season ? filterEpisodes(season.episodes, { text: epText, filter: epFilter }, progress) : []).map((ep) => (
              <li key={ep.id} className="relative">
                <EpisodeCard episode={ep} />
                {phase === 'active' && ep.available && (
                  <span className="absolute right-1 top-1 flex gap-1">
                    {(progress[ep.id]?.completed || (progress[ep.id]?.position ?? 0) >= 10) && (
                      <button
                        type="button"
                        data-focusable
                        data-focus-key={`ep-restart-${ep.id}`}
                        onClick={() => void progressAction(ep.id, 'restart').catch(() => undefined)}
                        className="rounded-pill bg-black/55 px-3 py-1 text-micro font-semibold text-ink-200 hover:bg-black/80 hover:text-white"
                      >
                        Reiniciar
                      </button>
                    )}
                    <button
                      type="button"
                      data-focusable
                      data-focus-key={`ep-mark-${ep.id}`}
                      onClick={() => void progressAction(ep.id, progress[ep.id]?.completed ? 'unwatched' : 'watched').catch(() => undefined)}
                      className="rounded-pill bg-black/55 px-3 py-1 text-micro font-semibold text-ink-200 hover:bg-black/80 hover:text-white"
                    >
                      {progress[ep.id]?.completed ? 'Marcar no visto' : 'Marcar visto'}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </motion.ol>
        </section>
      </main>
    </PageShell>
  );
}
