import { Play, X } from 'lucide-react';
import { apiUrl } from '../../lib/api';
import { hasRealTitle } from '../../lib/seriesMeta';
import type { EpisodeDto } from '../../types/api';

interface Props {
  next: EpisodeDto | null;
  /** Segundos de cuenta atrás (null = sin cuenta atrás: autoplay desactivado o cancelado). */
  countdown: number | null;
  total: number;
  note: string | null;
  onPlay: () => void;
  onCancel: () => void;
  onKeepWatching: () => void;
}

const label = (e: EpisodeDto) => (e.season === 0 ? `Especial ${e.number}` : `T${e.season} · E${e.number}`);

/** Tarjeta «A continuación»: miniatura, número y título reales; Reproducir ahora / Cancelar / Seguir viendo créditos. */
export function UpNextCard({ next, countdown, total, note, onPlay, onCancel, onKeepWatching }: Props) {
  const frac = countdown !== null && total > 0 ? 1 - countdown / total : 0;
  return (
    <div role="group" aria-label="Siguiente episodio" className="absolute bottom-[calc(8.5rem+env(safe-area-inset-bottom))] right-page z-10 w-[min(26rem,calc(100vw-2rem))] rounded-card bg-ink-900/[0.92] p-3 shadow-lift ring-1 ring-white/10 backdrop-blur">
      <div className="flex items-center gap-3">
        <span className="relative aspect-video w-[8.5rem] shrink-0 overflow-hidden rounded-[0.5rem] bg-ink-800">
          {next?.thumbnailUrl && <img src={apiUrl(next.thumbnailUrl)} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} />}
          <span className="absolute inset-0 flex items-center justify-center bg-black/30"><Play className="h-6 w-6 fill-white" /></span>
          {countdown !== null && <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span className="block h-full bg-flix" style={{ width: `${Math.round(frac * 100)}%`, transition: 'width 1s linear' }} /></span>}
        </span>
        <span className="min-w-0">
          <span className="eyebrow block text-ink-300">{countdown !== null ? `A continuación · ${countdown} s` : 'A continuación'}</span>
          <span className="mt-0.5 line-clamp-2 text-body font-semibold">
            {next ? `${label(next)}${hasRealTitle(next.title, next.number) ? ` · ${next.title}` : ''}` : 'Siguiente episodio'}
          </span>
        </span>
      </div>
      {note && <p className="mt-2 text-caption text-warn">{note}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" data-focusable data-autofocus onClick={onPlay} className="btn btn-brand press h-10 flex-1 px-4"><Play className="fill-current" /> Reproducir ahora</button>
        {countdown !== null && <button type="button" data-focusable onClick={onCancel} className="btn btn-secondary press h-10 px-4"><X /> Cancelar</button>}
        <button type="button" data-focusable onClick={onKeepWatching} className="btn btn-quiet press h-10 px-3 text-caption">Ver créditos</button>
      </div>
    </div>
  );
}
