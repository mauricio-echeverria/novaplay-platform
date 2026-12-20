import type { ClientCaps, PlaybackMode, PlaybackResponse } from '@contracts/playback';
import { useEffect, useRef, useState } from 'react';
import { apiUrl } from '../../lib/api';
import { capsQuery, detectCapabilities } from '../../lib/capabilities';

export interface PlaybackOptions {
  audio?: number;
  force?: PlaybackMode;
  /** Cambia para pedir un plan nuevo al servidor (p. ej. la variante adaptada fue expulsada de la caché). */
  refresh?: number;
}

export interface PlaybackHook {
  res: PlaybackResponse | null;
  /** Error al pedir/preparar la reproducción (el del reproductor <video> se gestiona aparte). */
  error: string | null;
  caps: ClientCaps | null;
}

const POLL_MS = 1000;
const GIVE_UP_MS = 20 * 60_000;
/** Fallos de red consecutivos tolerados al sondear (servidor reiniciándose, Wi‑Fi intermitente) antes de rendirse. */
const NET_RETRIES = 4;

/**
 * Pide al servidor el plan de reproducción (según las capacidades reales de este dispositivo) y lo sondea mientras se prepara.
 * El progreso que devuelve es real (FFmpeg); si no se puede medir llega null y no se inventa ningún porcentaje.
 */
export function usePlayback(episodeId: string, opts: PlaybackOptions): PlaybackHook {
  const [res, setRes] = useState<PlaybackResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [caps, setCaps] = useState<ClientCaps | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    const ctrl = new AbortController();
    let timer: number | undefined;
    const started = Date.now();
    let netFails = 0;
    setRes(null);
    setError(null);

    const tick = async (c: ClientCaps) => {
      try {
        const q = [capsQuery(c), opts.audio !== undefined ? `audio=${opts.audio}` : '', opts.force ? `force=${opts.force}` : ''].filter(Boolean).join('&');
        const r = await fetch(apiUrl(`/api/episodes/${episodeId}/playback?${q}`), { signal: ctrl.signal, cache: 'no-store' });
        if (!r.ok) {
          const j = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(j?.error?.message ?? `Error ${r.status}`);
        }
        const data = (await r.json()) as PlaybackResponse;
        if (mine !== seq.current) return;
        netFails = 0;
        setRes(data);
        if (data.status === 'failed') setError(data.error ?? 'No se pudo preparar el vídeo.');
        else if (data.status === 'preparing') {
          if (Date.now() - started > GIVE_UP_MS) setError('La preparación tarda demasiado. Inténtalo de nuevo más tarde.');
          else timer = window.setTimeout(() => void tick(c), POLL_MS);
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError' || mine !== seq.current) return;
        // Un corte de red (fetch lanza TypeError) no es un fallo definitivo: se reintenta con espera creciente.
        if (e instanceof TypeError && netFails < NET_RETRIES) {
          netFails++;
          timer = window.setTimeout(() => void tick(c), Math.min(8000, 1000 * 2 ** netFails));
          return;
        }
        setError((e as Error).message || 'No se pudo conectar con el servidor.');
      }
    };

    void detectCapabilities().then((c) => {
      if (mine !== seq.current) return;
      setCaps(c);
      void tick(c);
    });
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [episodeId, opts.audio, opts.force, opts.refresh]);

  return { res, error, caps };
}
