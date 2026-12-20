import type { PlayerSegment, SegmentKind } from '@contracts/segments';
import { formatTime } from './format';

/** Segundos antes del final del intervalo en los que el botón de omitir deja de ofrecerse. */
const END_MARGIN = 1.5;

export const SKIP_LABEL: Record<SegmentKind, string> = { intro: 'Omitir intro', recap: 'Omitir resumen', credits: 'Omitir créditos' };

/** Intervalo que contiene el instante actual (el que empieza antes gana; si no hay, null). Solo cuenta mientras quede margen. */
export function activeSegment(segments: PlayerSegment[], t: number): PlayerSegment | null {
  let best: PlayerSegment | null = null;
  for (const s of segments) if (t >= s.start && t < s.end - END_MARGIN && (!best || s.start < best.start)) best = s;
  return best;
}

/**
 * Destino del salto: el fin del intervalo. Si es (casi) el final del episodio y hay siguiente, el reproductor pasa al siguiente
 * en lugar de dejar el vídeo parado en el último fotograma.
 */
export function skipDestination(seg: PlayerSegment, duration: number): { to: number; endsEpisode: boolean } {
  const endsEpisode = duration > 0 && seg.end >= duration - 3;
  return { to: Math.min(seg.end, Math.max(0, duration - 0.5)), endsEpisode };
}

/** Salto automático: solo si el perfil lo pidió para ese tipo. */
export function autoSkipEnabled(kind: SegmentKind, prefs: { autoSkipIntro?: boolean; autoSkipRecap?: boolean; autoSkipCredits?: boolean } | undefined): boolean {
  if (!prefs) return false;
  return kind === 'intro' ? prefs.autoSkipIntro === true : kind === 'recap' ? prefs.autoSkipRecap === true : prefs.autoSkipCredits === true;
}

export const DEFAULT_COUNTDOWN = 10;
/** Cuando no hay créditos definidos, la tarjeta «A continuación» aparece en los últimos segundos (comportamiento previo). */
const FALLBACK_UP_NEXT_WINDOW = 40;

export interface UpNextInput {
  hasNext: boolean;
  isMovie: boolean;
  current: number;
  duration: number;
  credits: PlayerSegment | null;
  dismissed: boolean;
}

/** ¿Se muestra la tarjeta del siguiente episodio? Nunca en películas ni sin siguiente real. */
export function upNextVisible(i: UpNextInput): boolean {
  if (i.isMovie || !i.hasNext || i.dismissed || i.duration <= 0) return false;
  const left = i.duration - i.current;
  if (left <= 0.5) return false;
  if (i.credits) return i.current >= i.credits.start;
  return left <= FALLBACK_UP_NEXT_WINDOW;
}

/** Segundos que faltan para pasar solo al siguiente (null si el perfil desactivó la reproducción automática o se canceló). */
export function countdownLeft(opts: { autoplay: boolean | undefined; cancelled: boolean; seconds: number; shownAt: number | null; now: number }): number | null {
  if (opts.autoplay === false || opts.cancelled || opts.shownAt === null) return null;
  return Math.max(0, Math.ceil(opts.seconds - (opts.now - opts.shownAt) / 1000));
}

/** Aviso si entre este episodio y el siguiente falta uno (numeración con hueco en la misma temporada). */
export function missingBetween(cur: { season: number; number: number }, next: { season: number; number: number }): string | null {
  if (cur.season === next.season && next.number - cur.number > 1) {
    const missing = Array.from({ length: next.number - cur.number - 1 }, (_, k) => cur.number + k + 1);
    return missing.length === 1 ? `Falta el episodio ${missing[0]} en tu biblioteca.` : `Faltan los episodios ${missing[0]}–${missing[missing.length - 1]} en tu biblioteca.`;
  }
  return null;
}

/** «Quedan 12:30 · Termina 22:41» con la velocidad de reproducción. */
export function remainingText(current: number, duration: number, rate: number, now: Date): { left: string; endsAt: string } | null {
  if (!(duration > 0) || current > duration) return null;
  const secs = (duration - current) / (rate > 0 ? rate : 1);
  const end = new Date(now.getTime() + secs * 1000);
  return { left: formatTime(secs), endsAt: end.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false }) };
}
