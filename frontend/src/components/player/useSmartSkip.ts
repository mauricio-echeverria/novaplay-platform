import type { PlayerSegment } from '@contracts/segments';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { api, cinemaEvent } from '../../lib/api';
import { activeSegment, autoSkipEnabled, skipDestination } from '../../lib/segments';
import { profileStore } from '../../state/profile';

const EVENT = { intro: 'skip_intro', recap: 'skip_recap', credits: 'skip_credits' } as const;

/**
 * Smart Skip del reproductor: carga los intervalos APROBADOS del episodio, expone el que está activo y salta con
 * `currentTime` (sin reiniciar la reproducción). El salto automático solo ocurre si el perfil lo activó, y una sola vez
 * por intervalo y episodio: si la persona vuelve atrás a propósito, no se le vuelve a saltar.
 */
export function useSmartSkip(opts: { episodeId: string; current: number; duration: number; videoRef: RefObject<HTMLVideoElement | null>; onEndsEpisode: (auto: boolean) => void; enabled: boolean }) {
  const { episodeId, current, duration, videoRef, onEndsEpisode, enabled } = opts;
  const [segments, setSegments] = useState<PlayerSegment[]>([]);
  const done = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    setSegments([]);
    done.current = new Set();
    if (enabled) api.getSegments(episodeId).then((s) => alive && setSegments(s)).catch(() => undefined);
    return () => { alive = false; };
  }, [episodeId, enabled]);

  const active = useMemo(() => activeSegment(segments, current), [segments, current]);
  const credits = useMemo(() => segments.find((s) => s.kind === 'credits') ?? null, [segments]);

  const skip = (seg: PlayerSegment, auto = false) => {
    const v = videoRef.current;
    if (!v) return;
    done.current.add(`${seg.kind}:${seg.start}`);
    const { to, endsEpisode } = skipDestination(seg, duration || v.duration || 0);
    cinemaEvent(EVENT[seg.kind]);
    if (endsEpisode) { onEndsEpisode(auto); return; }
    v.currentTime = to;
  };

  // Salto automático (solo si el perfil lo pidió y el intervalo está aprobado: llegó aquí).
  useEffect(() => {
    if (!active) return;
    const key = `${active.kind}:${active.start}`;
    if (done.current.has(key)) return;
    if (autoSkipEnabled(active.kind, profileStore.get().profile?.prefs)) skip(active, true);
  }, [active?.kind, active?.start]);

  return { active, credits, segments, skip };
}
