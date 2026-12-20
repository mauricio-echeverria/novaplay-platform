import { Check, Play, TriangleAlert } from 'lucide-react';
import { formatDuration, formatTime } from '../lib/format';
import { hasRealTitle, resolutionLabel } from '../lib/seriesMeta';
import { fraction, isInProgress, useProgressMap } from '../state/progress';
import type { EpisodeDto } from '../types/api';
import { PlayLink } from './connect/PlayLink';
import { EpisodeThumb } from './EpisodeThumb';

/** Fila de episodio: miniatura real, estado (visto / en curso / pendiente), duración, resolución, sinopsis y avisos. */
export function EpisodeCard({ episode, autofocus = false }: { episode: EpisodeDto; autofocus?: boolean }) {
  const entry = useProgressMap()[episode.id];
  const watched = !!entry?.completed;
  const inProgress = !!entry && isInProgress(entry);
  const duration = formatDuration(episode.media?.durationSeconds);
  const unavailable = episode.available === false;
  const warning = unavailable ? 'Contenido no disponible: el archivo está vacío' : episode.media?.playbackWarning ?? (episode.playable ? null : 'Puede no ser compatible con este navegador');
  const resolution = episode.media?.height ? resolutionLabel(episode.media.height) : null;
  const label = episode.season === 0 ? `Especial ${episode.number}` : `Episodio ${episode.number}`;
  const titled = episode.hasTitle && hasRealTitle(episode.title, episode.number);
  const facts = [resolution, duration].filter((x): x is string => !!x).join(' · ');

  return (
    <PlayLink
      to={`/watch/${episode.id}`}
      data-focusable
      data-focus-key={`ep-${episode.id}`}
      {...(autofocus ? { 'data-autofocus': true } : {})}
      aria-label={`${label}${titled ? `: ${episode.title}` : ''}${watched ? ', visto' : ''}`}
      className="group press flex items-center gap-4 rounded-card p-2 transition-colors duration-fast hover:bg-white/[0.05] [.using-keys_&:focus]:bg-white/[0.07] md:gap-5 md:p-2.5"
    >
      <span className="relative aspect-video w-[8.5rem] shrink-0 overflow-hidden rounded-[0.6rem] bg-ink-800 shadow-card sm:w-[12rem] tv:w-[13.5rem]">
        <EpisodeThumb url={episode.thumbnailUrl} number={episode.number} />
        <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-fast group-hover:opacity-100 [.using-keys_a:focus_&]:opacity-100">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-ink-950">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </span>
        </span>
        {watched && (
          <span className="absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ok text-ink-950" aria-hidden="true">
            <Check className="h-4 w-4" strokeWidth={3} />
          </span>
        )}
        {entry && (inProgress || watched) && (
          <span className="absolute inset-x-0 bottom-0 h-[0.2rem] bg-white/25">
            <span className={`block h-full ${watched ? 'bg-ok' : 'bg-flix'}`} style={{ width: `${watched ? 100 : Math.round(fraction(entry) * 100)}%` }} />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        {titled && <span className="eyebrow block text-ink-400">{label}</span>}
        <span className="mt-1 line-clamp-2 text-body font-semibold leading-snug text-white md:text-lead">{titled ? episode.title : label}</span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-300">
          {inProgress && entry ? (
            <span className="font-semibold text-flix-400">Continuar · quedan {formatTime(Math.max(0, entry.duration - entry.position))}</span>
          ) : watched ? (
            <span className="font-semibold text-ok">Visto</span>
          ) : unavailable ? (
            <span className="font-semibold text-red-400">No disponible</span>
          ) : (
            <span className="font-semibold text-ink-400">Pendiente</span>
          )}
          {facts && <span className="tabular-nums">{facts}</span>}
        </span>
        {episode.description && <span className="mt-1.5 line-clamp-2 block text-caption leading-snug text-ink-300 md:line-clamp-3">{episode.description}</span>}
        {warning && (
          <span className={`mt-1.5 flex items-center gap-1.5 text-caption ${unavailable ? 'text-red-400' : 'text-warn'}`}>
            <TriangleAlert className="h-4 w-4 shrink-0" /> <span className="line-clamp-1">{warning}</span>
          </span>
        )}
      </span>
    </PlayLink>
  );
}
