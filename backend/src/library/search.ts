export const foldText = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Interpretación de una consulta de búsqueda: por título, o por referencia de episodio/temporada (con serie opcional). */
export type EpisodeQuery =
  | { kind: 'text'; needle: string }
  | { kind: 'episode'; series: string; season: number | null; number: number }
  | { kind: 'season'; series: string; season: number };

/**
 * Reconoce: `S01E07`, `1x07`, `s1e7 dragon ball`, `hunter e7`, `hunter 7`, `hunter episodio 7`, `hunter temporada 2`, `hunter t2`.
 * `series` va ya normalizado (sin tildes/mayúsculas) y puede ser '' (todas las series).
 */
export function parseEpisodeQuery(raw: string): EpisodeQuery {
  const q = foldText(raw).trim();
  let m = q.match(/^(.*?)\s*\bs(\d{1,2})\s*e(\d{1,3})\b\s*(.*)$/) ?? q.match(/^(.*?)\s*\b(\d{1,2})x(\d{1,3})\b\s*(.*)$/);
  if (m) return { kind: 'episode', series: `${m[1]} ${m[4]}`.trim(), season: Number(m[2]), number: Number(m[3]) };
  m = q.match(/^(.+?)\s+(?:temporada|season|t)\s*(\d{1,2})$/);
  if (m) return { kind: 'season', series: m[1]!.trim(), season: Number(m[2]) };
  m = q.match(/^(.+?)\s+(?:episodio|ep|capitulo|cap|e)?\s*(\d{1,3})$/);
  if (m) return { kind: 'episode', series: m[1]!.trim(), season: null, number: Number(m[2]) };
  return { kind: 'text', needle: q };
}
