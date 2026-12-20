import { Link } from 'react-router-dom';
import { plural } from '../lib/format';
import { useProgressMap } from '../state/progress';
import type { SeriesDto } from '../types/api';
import { Artwork } from './Artwork';

type Counts = Pick<SeriesDto, 'id' | 'episodeCount'> & { availableEpisodeCount?: number };

/** Episodios vistos / en curso del perfil activo y denominador (solo episodios reproducibles; los archivos vacíos no cuentan). */
function useSeriesProgressInfo(series: Counts) {
  const map = useProgressMap();
  let watched = 0;
  let inProgress = 0;
  for (const e of Object.values(map)) {
    if (e.seriesId !== series.id) continue;
    if (e.completed) watched++;
    else if (e.position >= 10) inProgress++;
  }
  const total = series.availableEpisodeCount ?? series.episodeCount;
  return { watched: Math.min(watched, total), inProgress, total, fraction: total > 0 ? Math.min(1, watched / total) : 0 };
}

/** Fracción de episodios vistos de una serie (solo datos reales del progreso del perfil). */
export function useSeriesProgress(series: Counts): number {
  return useSeriesProgressInfo(series).fraction;
}

/** Tarjeta vertical 2:3. El título va debajo (legible a distancia) y la información secundaria es discreta. */
export function SeriesCard({ series, className = '', note }: { series: SeriesDto; className?: string; note?: string }) {
  const info = useSeriesProgressInfo(series);
  const progress = info.fraction;
  // seasonCount del listado incluye «Especiales» (temporada 0): el total de episodios es el dato que no engaña.
  const total = plural(series.episodeCount, 'episodio', 'episodios');
  const meta = info.total > 0 && info.watched >= info.total ? `Completa · ${info.total}/${info.total}` : info.watched > 0 ? `${info.watched} de ${info.total} vistos` : info.inProgress > 0 ? 'En progreso' : total;
  return (
    <Link
      to={`/series/${series.id}`}
      data-focusable
      data-focus-key={`series-${series.id}`}
      className={`lift press group block shrink-0 rounded-card ${className}`}
      aria-label={`${series.name}, ${meta}`}
    >
      <div className="relative w-full overflow-hidden rounded-card bg-ink-800 shadow-card" style={{ paddingBottom: '150%' }}>
        <Artwork series={series} kind="poster" />
        <div className="pointer-events-none absolute inset-0 rounded-card ring-1 ring-inset ring-white/[0.07]" />
        {progress > 0 && (
          <div className="absolute inset-x-3 bottom-3 h-[0.2rem] overflow-hidden rounded-full bg-white/25">
            <div className="h-full rounded-full bg-flix" style={{ width: `${Math.max(4, progress * 100)}%` }} />
          </div>
        )}
      </div>
      <p className="mt-3 truncate text-[0.95rem] font-semibold text-ink-100">{series.name}</p>
      <p className="truncate text-caption text-ink-400">{meta}</p>
      {note && <p className="line-clamp-2 text-micro text-flix-300">{note}</p>}
    </Link>
  );
}
