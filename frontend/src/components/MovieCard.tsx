import { Link } from 'react-router-dom';
import { formatDuration } from '../lib/format';
import { movieAsSeries } from '../lib/movies';
import { fraction, useProgressMap } from '../state/progress';
import type { MovieDto } from '../types/api';
import { Artwork } from './Artwork';

/** Tarjeta vertical 2:3 de película: título, año y estado de reproducción (sin temporadas ni episodios). */
export function MovieCard({ movie, className = '', note }: { movie: MovieDto; className?: string; note?: string }) {
  const entry = useProgressMap()[movie.mediaId];
  const watched = !!entry?.completed;
  const pct = entry && !entry.completed ? fraction(entry) : 0;
  const state = watched ? 'Vista' : pct > 0 && entry!.position >= 10 ? 'En progreso' : formatDuration(movie.durationSeconds);
  const meta = [movie.year, state].filter(Boolean).join(' · ');
  return (
    <Link to={`/movies/${movie.id}`} data-focusable data-focus-key={`movie-${movie.id}`} className={`lift press group block shrink-0 rounded-card ${className}`} aria-label={`${movie.title}${meta ? `, ${meta}` : ''}`}>
      <div className="relative w-full overflow-hidden rounded-card bg-ink-800 shadow-card" style={{ paddingBottom: '150%' }}>
        <Artwork series={movieAsSeries(movie)} kind="poster" />
        <div className="pointer-events-none absolute inset-0 rounded-card ring-1 ring-inset ring-white/[0.07]" />
        {pct > 0 && entry!.position >= 10 && (
          <div className="absolute inset-x-3 bottom-3 h-[0.2rem] overflow-hidden rounded-full bg-white/25">
            <div className="h-full rounded-full bg-flix" style={{ width: `${Math.max(4, pct * 100)}%` }} />
          </div>
        )}
      </div>
      <p className="mt-3 truncate text-[0.95rem] font-semibold text-ink-100">{movie.title}</p>
      <p className="truncate text-caption text-ink-400">{meta}</p>
      {note && <p className="line-clamp-2 text-micro text-flix-300">{note}</p>}
    </Link>
  );
}
