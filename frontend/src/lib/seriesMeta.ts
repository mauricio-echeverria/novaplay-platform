import type { EpisodeDto, SeasonWithEpisodesDto, SeriesDetailDto, SeriesDto } from '../types/api';
import { normalizeText, plural } from './format';

/** Temporadas regulares (la 0 son especiales: películas, OVAs…) — no se cuentan como "temporadas". */
export function seasonSummary(seasons: Pick<SeasonWithEpisodesDto, 'number' | 'episodeCount'>[]): {
  seasons: number;
  episodes: number;
  specials: number;
} {
  const regular = seasons.filter((s) => s.number > 0);
  return {
    seasons: regular.length,
    episodes: regular.reduce((n, s) => n + s.episodeCount, 0),
    specials: seasons.filter((s) => s.number === 0).reduce((n, s) => n + s.episodeCount, 0),
  };
}

/** "1 temporada · 26 episodios · 3 especiales" (solo datos reales). */
export function summaryParts(seasons: Pick<SeasonWithEpisodesDto, 'number' | 'episodeCount'>[]): string[] {
  const s = seasonSummary(seasons);
  return [
    s.seasons ? plural(s.seasons, 'temporada', 'temporadas') : null,
    s.episodes ? plural(s.episodes, 'episodio', 'episodios') : null,
    s.specials ? plural(s.specials, 'especial', 'especiales') : null,
  ].filter((x): x is string => !!x);
}

/** Orden de visualización de temporadas: regulares primero, especiales al final. */
export function orderSeasons<T extends { number: number }>(seasons: T[]): T[] {
  return [...seasons].sort((a, b) => (a.number === 0 ? 1 : 0) - (b.number === 0 ? 1 : 0) || a.number - b.number);
}

/** Resolución más común de los episodios analizados ("1080p", "720p"…); null si aún no hay datos. */
export function dominantResolution(episodes: Pick<EpisodeDto, 'media'>[]): string | null {
  const counts = new Map<number, number>();
  for (const e of episodes) if (e.media?.height) counts.set(e.media.height, (counts.get(e.media.height) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? resolutionLabel(top[0]) : null;
}

export function resolutionLabel(height: number): string {
  if (height >= 2000) return '4K';
  if (height >= 1000) return '1080p';
  if (height >= 700) return '720p';
  return `${height}p`;
}

const isHd = (height: number | null | undefined) => !!height && height >= 700;

export function allEpisodes(detail: SeriesDetailDto | null): EpisodeDto[] {
  return detail ? detail.seasons.flatMap((s) => s.episodes) : [];
}

/** ¿El título del episodio aporta algo, o es solo "Episodio 3" / "Episode 03" / "3"? Evita repetir el número. */
export function hasRealTitle(title: string | null | undefined, number: number): boolean {
  if (!title) return false;
  const m = title.trim().match(/^(?:(?:episodio|episode|ep\.?|cap[ií]tulo|especial|special)\s*)?0*(\d+)$/i);
  return !(m && Number(m[1]) === number);
}

type MetaFields = Pick<SeriesDto, 'originalTitle' | 'alternativeTitles' | 'language' | 'studio' | 'contentRating' | 'status'>;

/** Datos de ficha realmente presentes en metadata.json (los ausentes no se muestran ni se inventan). */
export function seriesFacts(s: MetaFields, locale = 'es'): Array<{ label: string; value: string }> {
  const facts: Array<{ label: string; value: string }> = [];
  if (s.studio) facts.push({ label: 'Estudio', value: s.studio });
  if (s.language) {
    let name = s.language;
    try {
      name = new Intl.DisplayNames([locale], { type: 'language' }).of(s.language) ?? s.language;
    } catch {
      /* código no válido o sin Intl.DisplayNames: se muestra el código tal cual */
    }
    facts.push({ label: 'Idioma original', value: name.charAt(0).toUpperCase() + name.slice(1) });
  }
  if (s.status) facts.push({ label: 'Estado', value: s.status === 'finished' ? 'Finalizada' : 'En emisión' });
  if (s.contentRating) facts.push({ label: 'Clasificación', value: s.contentRating });
  return facts;
}

/** Texto en el que busca el buscador: nombre, título original, títulos alternativos y géneros (tolerante a acentos). */
export function searchHaystack(s: Pick<SeriesDto, 'name' | 'genres'> & Pick<MetaFields, 'originalTitle' | 'alternativeTitles'>): string {
  return normalizeText([s.name, s.originalTitle ?? '', ...(s.alternativeTitles ?? []), ...s.genres].join(' '));
}
