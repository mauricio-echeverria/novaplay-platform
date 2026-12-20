import { Link } from 'react-router-dom';
import { apiUrl } from '../lib/api';
import { plural } from '../lib/format';
import type { SeriesDto } from '../types/api';
import { Artwork } from './Artwork';
import { useSeriesProgress } from './SeriesCard';

/**
 * Tarjeta panorámica (16:9) para bibliotecas pequeñas: con pocas series, la imagen grande llena la pantalla
 * con intención en lugar de dejar dos pósters diminutos en un mar vacío.
 */
export function CollectionCard({ series }: { series: SeriesDto }) {
  const progress = useSeriesProgress(series);
  const meta = [series.year, plural(series.episodeCount, 'episodio', 'episodios')].filter(Boolean).join(' · ');
  return (
    <Link
      to={`/series/${series.id}`}
      data-focusable
      data-focus-key={`series-${series.id}`}
      className="lift press group relative block overflow-hidden rounded-card bg-ink-800 shadow-card"
      aria-label={`${series.name}, ${meta}`}
    >
      <div className="relative w-full" style={{ paddingBottom: '50%' }}>
        <Artwork series={series} kind="backdrop" position="70% 30%" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-black/60 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-[5%]">
          {series.logoUrl ? (
            <img src={apiUrl(series.logoUrl)} alt={series.name} className="max-h-[3.5rem] max-w-[60%] object-contain object-left" draggable={false} />
          ) : (
            <p className="font-display text-[clamp(1.9rem,3.2vw,3.2rem)] leading-[0.92] tracking-wide">{series.name}</p>
          )}
          <p className="mt-2 text-caption text-ink-200">{meta}</p>
          {progress > 0 && (
            <div className="mt-3 h-[0.2rem] w-1/3 overflow-hidden rounded-full bg-white/25">
              <div className="h-full rounded-full bg-flix" style={{ width: `${Math.max(4, progress * 100)}%` }} />
            </div>
          )}
        </div>
        <div className="pointer-events-none absolute inset-0 rounded-card ring-1 ring-inset ring-white/[0.07]" />
      </div>
    </Link>
  );
}
