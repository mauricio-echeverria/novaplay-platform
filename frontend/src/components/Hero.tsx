import { AnimatePresence, motion } from 'framer-motion';
import { PlayLink } from './connect/PlayLink';
import { Info, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAmbientColor } from '../lib/ambient';
import { api, apiUrl } from '../lib/api';
import { prefersReducedMotion } from '../lib/device';
import { heroDevice, heroLogoWidth } from '../lib/heroLogo';
import { formatDuration, plural } from '../lib/format';
import { nextIndex, ROTATE_EVERY_MS, shouldRotate } from '../lib/rotation';
import { allEpisodes, dominantResolution, summaryParts } from '../lib/seriesMeta';
import { isInProgress, pickPlayTarget, useProgressMap, type PlayTarget } from '../state/progress';
import type { SeriesDetailDto, SeriesDto } from '../types/api';
import { Artwork } from './Artwork';
import { FavoriteButton } from './FavoriteButton';

const details = new Map<string, Promise<SeriesDetailDto>>();
const loadDetail = (id: string) => {
  if (!details.has(id)) details.set(id, api.getSeries(id).catch((e) => (details.delete(id), Promise.reject(e))));
  return details.get(id)!;
};

/**
 * CinematicHero: destacado inmersivo con rotación entre series. Los botones son SIEMPRE los mismos elementos
 * (no se recrean al rotar), así el foco del mando nunca salta; solo cambian imagen y textos.
 */
type HeroItem = SeriesDto & { isMovie?: true; mediaId?: string; durationSeconds?: number | null };
export function Hero({ items }: { items: HeroItem[] }) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const lastInteraction = useRef(0);
  const [tick, setTick] = useState(0); // reinicia el indicador de progreso al cambiar de serie
  const [logoDims, setLogoDims] = useState<Record<string, { w: number; h: number }>>({});
  const sectionRef = useRef<HTMLElement | null>(null);
  const inView = useRef(true);
  useEffect(() => {
    // La rotación solo avanza mientras el destacado está a la vista (si no, gasta decodificación de imágenes sin que nadie la vea).
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => { inView.current = !!e?.isIntersecting; }, { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const series = items[Math.min(index, items.length - 1)]!;
  const ambient = useAmbientColor(series.backdropUrl ? apiUrl(series.backdropUrl) : series.posterUrl ? apiUrl(series.posterUrl) : null);

  // Detalle de la serie actual: contadores reales y destino de "Reproducir/Continuar".
  const progress = useProgressMap();
  const [detail, setDetail] = useState<SeriesDetailDto | null>(null);
  useEffect(() => {
    let alive = true;
    setDetail(null);
    if (series.isMovie) return undefined;
    loadDetail(series.id).then((d) => alive && setDetail(d)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [series.id, series.posterUrl, series.backdropUrl]);
  const movieEntry = series.isMovie && series.mediaId ? progress[series.mediaId] : undefined;
  const target: PlayTarget | null = series.isMovie ? (series.mediaId ? { episodeId: series.mediaId, label: movieEntry && isInProgress(movieEntry) ? 'Continuar' : 'Reproducir' } : null) : detail ? pickPlayTarget(allEpisodes(detail), progress) : null;

  // Rotación
  useEffect(() => {
    if (items.length < 2) return;
    const id = window.setInterval(() => {
      if (
        shouldRotate({
          count: items.length,
          hovered,
          hidden: document.visibilityState === 'hidden' || !inView.current,
          reducedMotion: prefersReducedMotion(),
          lastInteraction: lastInteraction.current,
          now: Date.now(),
        })
      ) {
        setIndex((i) => nextIndex(i, items.length));
        setTick((t) => t + 1);
      }
    }, ROTATE_EVERY_MS);
    return () => window.clearInterval(id);
  }, [items.length, hovered]);
  useEffect(() => {
    if (index >= items.length) setIndex(0);
  }, [index, items.length]);

  const choose = (i: number) => {
    lastInteraction.current = Date.now();
    setIndex(i);
    setTick((t) => t + 1);
  };

  const meta = [
    series.year ? String(series.year) : null,
    ...(series.isMovie ? [formatDuration(series.durationSeconds)] : detail ? summaryParts(detail.seasons) : [plural(series.episodeCount, 'episodio', 'episodios')]),
  ].filter(Boolean) as string[];
  const resolution = detail && !series.isMovie ? dominantResolution(allEpisodes(detail)) : null;
  const playTo = target ? `/watch/${target.episodeId}` : `/${series.isMovie ? 'movies' : 'series'}/${series.id}`;
  const paused = hovered || items.length < 2;

  return (
    <section
      ref={sectionRef}
      data-scroll-top
      aria-roledescription="carrusel"
      aria-label="Contenido destacado"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={() => (lastInteraction.current = Date.now())}
      onPointerDown={() => (lastInteraction.current = Date.now())}
      className="relative isolate overflow-hidden"
      style={{ ['--ambient' as string]: ambient }}
    >
      {/* Imagen: 16:9 a sangre en escritorio/TV; en móvil un encuadre vertical con el sujeto (a la derecha en los backdrops). */}
      <div className="relative h-[min(76vh,40rem)] min-h-[28rem] md:h-[min(88vh,64rem)] md:min-h-[34rem]">
        <AnimatePresence initial={false}>
          <motion.div
            key={series.id}
            className="absolute inset-0"
            initial={{ opacity: 0, scale: 1.04 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ opacity: { duration: 0.9 }, scale: { duration: 8, ease: 'linear' } }}
          >
            <Artwork series={series} kind="backdrop" eager position="72% 30%" />
          </motion.div>
        </AnimatePresence>
        {/* Luz ambiental del contenido + velos de legibilidad */}
        <div className="absolute inset-0 transition-[background] duration-slow" style={{ background: 'radial-gradient(70% 90% at 8% 100%, rgb(var(--ambient) / 0.45), transparent 70%)' }} />
        <div className="scrim-left absolute inset-0 hidden md:block" />
        <div className="scrim-bottom absolute inset-0 hidden md:block" />
        <div className="scrim-mobile absolute inset-0 md:hidden" />
      </div>

      <div className="absolute inset-x-0 bottom-0 px-page pb-6 md:bottom-[12%] md:pb-0">
        <div className={series.logoUrl ? 'max-w-[min(52vw,64rem)]' : 'max-w-[44rem]'}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={series.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.45 }}>
              <p className="eyebrow mb-3 flex items-center gap-2">
                <span className="inline-block h-[0.45rem] w-[0.45rem] rounded-full bg-flix" />
                {series.genres.length ? series.genres.slice(0, 3).join(' · ') : series.isMovie ? 'Película destacada' : 'Serie destacada'}
              </p>
              <h1 className="font-display text-hero drop-shadow-[0_0.25rem_1.5rem_rgba(0,0,0,0.55)]">
                {series.logoUrl ? (
                  <img
                    src={apiUrl(series.logoUrl)}
                    alt={series.name}
                    onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; setLogoDims((d) => (d[series.id]?.w === w ? d : { ...d, [series.id]: { w, h } })); }}
                    className="max-w-full object-contain object-left"
                    style={{ width: heroLogoWidth(logoDims[series.id]?.w ?? 0, logoDims[series.id]?.h ?? 0, heroDevice(document.documentElement.classList.contains('tv'), window.innerWidth)) ?? 'min(60vw, 28rem)', maxHeight: '24vh', height: 'auto' }}
                    draggable={false}
                  />
                ) : (
                  series.name
                )}
              </h1>
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.95rem] font-medium text-ink-200 md:text-lead">
                {meta.map((m, i) => (
                  <span key={m} className="flex items-center gap-3">
                    {i > 0 && <span className="h-1 w-1 rounded-full bg-ink-400" />}
                    {m}
                  </span>
                ))}
                {resolution && <span className="chip chip-outline">{resolution}</span>}
              </div>
              {series.description && <p className="mt-4 line-clamp-3 max-w-[38rem] text-body text-ink-200 md:text-lead">{series.description}</p>}
            </motion.div>
          </AnimatePresence>

          <div className="mt-6 flex items-center gap-3">
            <PlayLink to={playTo} data-focusable data-autofocus data-focus-key="hero-play" className="btn btn-brand press flex-1 md:flex-none md:px-8">
              <Play className="fill-current" /> {target?.label ?? 'Ver serie'}
            </PlayLink>
            <Link to={`/${series.isMovie ? 'movies' : 'series'}/${series.id}`} data-focusable data-focus-key="hero-info" className="btn btn-secondary press btn-icon md:w-auto md:px-6" aria-label="Más información">
              <Info /> <span className="hidden md:inline">Más información</span>
            </Link>
            <FavoriteButton seriesId={series.id} iconOnly focusKey="hero-fav" />
          </div>
        </div>
      </div>

      {/* Indicadores discretos (y seleccionables) del contenido destacado */}
      {items.length > 1 && (
        <div className="absolute bottom-7 right-page hidden items-center gap-2 md:flex md:bottom-[12%]" role="tablist" aria-label="Elegir serie destacada">
          {items.map((s, i) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={s.name}
              data-focusable
              data-focus-key={`hero-dot-${i}`}
              onClick={() => choose(i)}
              className="group relative h-[0.3rem] w-8 overflow-hidden rounded-full bg-white/25 transition-[width] duration-base data-[on=true]:w-14"
              data-on={i === index}
            >
              {i === index && (
                <span
                  key={tick}
                  className="absolute inset-0 origin-left rounded-full bg-white"
                  style={paused ? undefined : { animation: `hf-fill ${ROTATE_EVERY_MS}ms linear forwards` }}
                />
              )}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
