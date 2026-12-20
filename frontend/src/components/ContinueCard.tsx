import { Ellipsis, Play } from 'lucide-react';
import { PlayLink } from './connect/PlayLink';
import { CastButton } from './connect/CastButton';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiUrl } from '../lib/api';
import { formatTime } from '../lib/format';
import { hasRealTitle } from '../lib/seriesMeta';
import { progressAction, useProfileStore } from '../state/profile';
import { fraction, type ProgressEntry } from '../state/progress';
import type { SeriesDto } from '../types/api';
import { Artwork } from './Artwork';
import { Img } from './Img';

/** "Continuar viendo": fotograma real del episodio (o el fondo de la serie), progreso y tiempo restante. */
export function ContinueCard({ entry, series }: { entry: ProgressEntry; series: SeriesDto }) {
  const remaining = Math.max(0, entry.duration - entry.position);
  const isMovie = !!(series as { isMovie?: true }).isMovie;
  const label = isMovie ? 'Película' : entry.season === 0 ? `Especial ${entry.number}` : `T${entry.season} · E${entry.number}`;
  const { phase } = useProfileStore();
  const [menu, setMenu] = useState(false);
  const act = (a: 'restart' | 'watched' | 'unwatched' | 'hide') => { setMenu(false); void progressAction(entry.episodeId, a).catch(() => undefined); };
  const item = 'btn btn-secondary h-10 w-full justify-center px-2 text-[0.78rem] leading-tight';
  return (
    <div className="relative shrink-0">
    <PlayLink
      to={`/watch/${entry.episodeId}`}
      data-focusable
      data-focus-key={`continue-${entry.episodeId}`}
      className="lift press group block w-[17rem] rounded-card sm:w-[20rem] tv:w-[22rem]"
      aria-label={`Continuar ${entry.seriesName}, ${label}, quedan ${Math.round(remaining / 60)} minutos`}
    >
      <div className="relative w-full overflow-hidden rounded-card bg-ink-800 shadow-card" style={{ paddingBottom: '56.25%' }}>
        <Img src={apiUrl(`/api/episodes/${entry.episodeId}/thumbnail`)} fallback={<Artwork series={series} kind="backdrop" />} />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
        <span className="absolute left-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 opacity-90 backdrop-blur transition-colors group-hover:bg-flix group-focus:bg-flix">
          <Play className="ml-0.5 h-4 w-4 fill-white text-white" />
        </span>
        <div className="absolute inset-x-3 bottom-3">
          <p className="truncate text-[0.95rem] font-semibold">{entry.seriesName}</p>
          <div className="mt-1.5 flex items-center gap-2 text-micro text-ink-200">
            <span className="font-bold">{label}</span>
            <span className="h-[0.2rem] flex-1 overflow-hidden rounded-full bg-white/25">
              <span className="block h-full rounded-full bg-flix" style={{ width: `${Math.round(fraction(entry) * 100)}%` }} />
            </span>
            <span className="tabular-nums">{remaining >= 60 ? `${Math.round(remaining / 60)} min` : formatTime(remaining)}</span>
          </div>
        </div>
      </div>
      {!isMovie && hasRealTitle(entry.title, entry.number) && <p className="mt-2 truncate px-0.5 text-caption text-ink-400">{entry.title}</p>}
    </PlayLink>
    {phase === 'active' && (
      <>
        <button type="button" data-focusable data-focus-key={`continue-menu-${entry.episodeId}`} aria-label={`Opciones de ${entry.seriesName}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}
          className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 backdrop-blur hover:bg-flix focus:bg-flix">
          <Ellipsis className="h-5 w-5" />
        </button>
        {menu && (
          <div role="menu" className="absolute inset-0 z-20 grid grid-cols-2 content-center gap-1.5 rounded-card bg-ink-950/92 p-2 backdrop-blur"
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(false); } }}>
            <button type="button" role="menuitem" data-focusable data-autofocus onClick={() => act('restart')} className={item}>Reiniciar</button>
            <button type="button" role="menuitem" data-focusable onClick={() => act('watched')} className={item}>Marcar visto</button>
            <button type="button" role="menuitem" data-focusable onClick={() => act('unwatched')} className={item}>Marcar no visto</button>
            <button type="button" role="menuitem" data-focusable onClick={() => act('hide')} className={item}>Quitar</button>
            <CastButton episodeId={entry.episodeId} className={`${item} col-span-2`} />
          </div>
        )}
      </>
    )}
    </div>
  );
}
