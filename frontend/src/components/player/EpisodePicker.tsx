import { X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api, apiUrl } from '../../lib/api';
import { hasRealTitle } from '../../lib/seriesMeta';
import type { EpisodeDto } from '../../types/api';

interface Props { episode: EpisodeDto; onPick: (id: string) => void; onClose: () => void }

/** Selector rápido de episodios de la temporada actual, sin salir del reproductor. */
export function EpisodePicker({ episode, onPick, onClose }: Props) {
  const [eps, setEps] = useState<EpisodeDto[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    api.getSeries(episode.seriesId).then((s) => alive && setEps(s.seasons.find((x) => x.number === episode.season)?.episodes ?? [])).catch(() => alive && setEps([]));
    return () => { alive = false; };
  }, [episode.seriesId, episode.season]);
  useEffect(() => {
    if (!eps) return;
    const cur = ref.current?.querySelector<HTMLElement>('[data-current="true"]');
    (cur ?? ref.current?.querySelector<HTMLElement>('[data-focusable]'))?.focus();
    cur?.scrollIntoView({ block: 'center' });
  }, [eps]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.keyCode === 10009 || e.keyCode === 461) { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
  };
  return (
    <div className="absolute inset-0 z-30 flex justify-end bg-black/50" onKeyDown={onKey} role="dialog" aria-label="Episodios de la temporada">
      <div ref={ref} className="flex h-full w-[min(28rem,100vw)] flex-col bg-ink-900/95 p-4 backdrop-blur">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-headline">Temporada {episode.season}</h2>
          <button type="button" data-focusable onClick={onClose} className="btn btn-quiet btn-icon press" aria-label="Cerrar"><X /></button>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {!eps && <p className="text-ink-300">Cargando…</p>}
          {eps?.map((e) => (
            <button key={e.id} type="button" data-focusable data-current={e.id === episode.id} disabled={!e.available} onClick={() => onPick(e.id)}
              className={`flex w-full items-center gap-3 rounded-[0.6rem] p-2 text-left ${e.id === episode.id ? 'bg-flix/25 ring-1 ring-flix-400' : 'bg-white/5 hover:bg-white/10'} disabled:opacity-40`}>
              <span className="relative aspect-video w-24 shrink-0 overflow-hidden rounded bg-ink-800">{e.thumbnailUrl && <img src={apiUrl(e.thumbnailUrl)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" draggable={false} />}</span>
              <span className="min-w-0"><span className="block text-caption text-ink-300">Episodio {e.number}</span><span className="line-clamp-2 text-body font-semibold">{hasRealTitle(e.title, e.number) ? e.title : `Episodio ${e.number}`}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
