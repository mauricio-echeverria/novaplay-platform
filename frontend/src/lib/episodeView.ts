import type { EpisodeDto } from '../types/api';
import { normalizeText } from './format';
import { isInProgress, type ProgressEntry } from '../state/progress';

export type EpisodeState = 'unseen' | 'in-progress' | 'watched' | 'unavailable';
export function episodeState(ep: Pick<EpisodeDto, 'id' | 'available'>, progress: Record<string, ProgressEntry>): EpisodeState {
  if (!ep.available) return 'unavailable'; // los archivos vacíos no cuentan como contenido reproducible
  const e = progress[ep.id];
  if (e?.completed) return 'watched';
  return e && isInProgress(e) ? 'in-progress' : 'unseen';
}

export interface SeasonProgress { total: number; available: number; watched: number; inProgress: number; pending: number; unavailable: number; pct: number }
export function seasonProgress(eps: Array<Pick<EpisodeDto, 'id' | 'available'>>, progress: Record<string, ProgressEntry>): SeasonProgress {
  const r = { total: eps.length, available: 0, watched: 0, inProgress: 0, pending: 0, unavailable: 0, pct: 0 };
  for (const ep of eps) {
    const s = episodeState(ep, progress);
    if (s === 'unavailable') { r.unavailable++; continue; }
    r.available++;
    if (s === 'watched') r.watched++;
    else if (s === 'in-progress') { r.inProgress++; r.pending++; } else r.pending++;
  }
  r.pct = r.available ? Math.round((r.watched / r.available) * 100) : 0;
  return r;
}

/** Primer episodio disponible que no está visto (en orden de reproducción), sin suponer que sea el siguiente al último reproducido. */
export function nextPending<T extends Pick<EpisodeDto, 'id' | 'available'>>(eps: T[], progress: Record<string, ProgressEntry>): T | undefined {
  return eps.find((ep) => { const s = episodeState(ep, progress); return s === 'unseen' || s === 'in-progress'; });
}

export type EpisodeFilter = 'all' | 'watched' | 'pending' | 'in-progress' | 'untitled';
export interface EpisodeQuery { text: string; filter: EpisodeFilter }

/** Texto libre: «7», «e7», «s1e7», «1x07» (número/temporada) o parte del título/sinopsis (sin tildes ni mayúsculas). */
export function matchesText(ep: Pick<EpisodeDto, 'number' | 'season' | 'title' | 'originalTitle' | 'description'>, raw: string): boolean {
  const q = normalizeText(raw.trim());
  if (!q) return true;
  const code = /^(?:s(\d+)\s*e|(\d+)\s*x)(\d+)$/.exec(q);
  if (code) return ep.season === Number(code[1] ?? code[2]) && ep.number === Number(code[3]);
  const num = /^e?(\d+)$/.exec(q);
  if (num) return ep.number === Number(num[1]) || normalizeText(ep.title).includes(q);
  return normalizeText([ep.title, ep.originalTitle ?? '', ep.description ?? ''].join(' ')).includes(q);
}

export function filterEpisodes<T extends EpisodeDto>(eps: T[], q: EpisodeQuery, progress: Record<string, ProgressEntry>): T[] {
  return eps.filter((ep) => {
    if (!matchesText(ep, q.text)) return false;
    const s = episodeState(ep, progress);
    switch (q.filter) {
      case 'watched': return s === 'watched';
      case 'pending': return s === 'unseen' || s === 'in-progress';
      case 'in-progress': return s === 'in-progress';
      case 'untitled': return !ep.hasTitle;
      default: return true;
    }
  });
}
