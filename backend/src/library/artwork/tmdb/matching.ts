import { normalizeKey } from '../ArtworkResolver.js';
import type { TmdbSearchHit } from './TmdbClient.js';

export interface MatchQuery {
  /** Todos los nombres conocidos de la obra: título, original, alternativos, carpeta. */
  names: string[];
  year?: number;
}

export interface ScoredHit extends TmdbSearchHit {
  score: number;
  reasons: string[];
}

const stripSeason = (s: string) => s.replace(/\b(season|temporada|s)\s*\d+\b/gi, '').replace(/\b(the )?(animation|anime|tv)\b/gi, '');

/** Puntúa un resultado de TMDB contra los nombres/año conocidos (0–100). Determinista y explicable. */
export function scoreHit(hit: TmdbSearchHit, q: MatchQuery, extraTitles: string[] = []): ScoredHit {
  const reasons: string[] = [];
  const mine = [...new Set(q.names.map((n) => normalizeKey(stripSeason(n))).filter(Boolean))];
  const theirs = [...new Set([hit.title, hit.originalTitle, ...extraTitles].map((n) => normalizeKey(stripSeason(n))).filter(Boolean))];
  let score = 0;
  if (mine.some((m) => theirs.includes(m))) {
    score += 70;
    reasons.push('título exacto');
  } else if (mine.some((m) => m.length >= 5 && theirs.some((t) => t.length >= 5 && (t.startsWith(m) || m.startsWith(t))))) {
    score += 40;
    reasons.push('título parcial');
  } else if (mine.some((m) => m.length >= 5 && theirs.some((t) => t.includes(m) || m.includes(t)))) {
    score += 22;
    reasons.push('título contenido');
  }
  if (q.year && hit.year) {
    const d = Math.abs(q.year - hit.year);
    if (d === 0) { score += 25; reasons.push('mismo año'); }
    else if (d === 1) { score += 15; reasons.push('año ±1'); }
    else if (d <= 3) { score += 3; reasons.push(`año ±${d}`); }
    else { score -= 15; reasons.push(`año distinto (${hit.year})`); }
  }
  score += Math.min(5, hit.voteCount / 200);
  return { ...hit, score: Math.max(0, Math.min(100, Math.round(score * 10) / 10)), reasons };
}

export type MatchVerdict = 'confident' | 'ambiguous' | 'none';

/** Un único candidato claro: puntuación alta Y margen sobre el segundo. Cualquier duda = ambiguous (nunca se autoselecciona). */
export function judge(scored: ScoredHit[], q: MatchQuery): { verdict: MatchVerdict; best?: ScoredHit } {
  const sorted = [...scored].sort((a, b) => b.score - a.score || b.voteCount - a.voteCount);
  const [a, b] = sorted;
  if (!a || a.score < 50) return { verdict: sorted.length ? 'ambiguous' : 'none', ...(a ? { best: a } : {}) };
  // Sin año local no hay forma de distinguir remakes: exige además que no haya otro título exacto.
  const needsYear = !q.year && !!b && b.score >= a.score - 10;
  if (needsYear || (b && a.score - b.score < 15)) return { verdict: 'ambiguous', best: a };
  return { verdict: 'confident', best: a };
}
