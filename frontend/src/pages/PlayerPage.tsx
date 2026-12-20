import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { ErrorState } from '../components/States';
import { ApiError, api } from '../lib/api';
import { isActive, syncNow } from '../state/profile';
import type { EpisodeDto } from '../types/api';

export function PlayerPage() {
  const { episodeId = '' } = useParams();
  const navigate = useNavigate();
  const [episode, setEpisode] = useState<EpisodeDto | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let cancelled = false;
    setEpisode(null);
    setError(null);
    // Con perfil: se trae el progreso más reciente del servidor antes de reanudar (otro dispositivo pudo avanzar).
    Promise.all([api.getEpisode(episodeId), isActive() ? syncNow(true) : undefined]).then(([e]) => !cancelled && setEpisode(e)).catch((e: ApiError) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
  }, [episodeId]);

  const exit = useCallback(() => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate(episode ? `/${episode.movie ? 'movies' : 'series'}/${episode.seriesId}` : '/', { replace: true });
  }, [navigate, episode]);

  if (error) {
    return <ErrorState message={error.status === 404 ? episodeId ? 'Este contenido ya no está disponible.' : '' : error.message} />;
  }
  if (!episode) {
    return (
      <div className="flex h-screen items-center justify-center bg-black" aria-busy="true">
        <div className="h-14 w-14 animate-spin rounded-full border-[0.25rem] border-white/15 border-t-flix" aria-label="Cargando episodio" />
      </div>
    );
  }
  return (
    <VideoPlayer
      key={episode.id}
      episode={episode}
      onExit={exit}
      onNavigate={(id) => navigate(`/watch/${id}`, { replace: true })}
      onSeries={() => navigate(`/${episode.movie ? 'movies' : 'series'}/${episode.seriesId}`)}
    />
  );
}
