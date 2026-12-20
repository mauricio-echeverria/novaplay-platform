import type { MetadataCoverage } from '../contracts/admin.js';
import type { LibraryService } from '../library/library.service.js';

const pct = (a: number, b: number) => (b === 0 ? 100 : Math.round((a / b) * 100));

/** Cobertura de metadatos calculada sobre el catálogo ya escaneado (sin recorrer disco ni llamar a servicios externos). */
export function buildMetadataCoverage(library: LibraryService): MetadataCoverage {
  const rows: MetadataCoverage['series'] = [];
  const t = { series: 0, seriesWithDescription: 0, seriesWithGenres: 0, episodes: 0, episodesTitled: 0, episodesDescribed: 0 };
  for (const dto of library.listSeries()) {
    const d = library.getSeries(dto.id);
    if (!d) continue;
    const eps = d.seasons.flatMap((s) => s.episodes);
    const titled = eps.filter((e) => e.hasTitle).length;
    const described = eps.filter((e) => !!e.description).length;
    const hasDescription = !!dto.description;
    const hasGenres = dto.genres.length > 0;
    t.series++; t.episodes += eps.length; t.episodesTitled += titled; t.episodesDescribed += described;
    if (hasDescription) t.seriesWithDescription++;
    if (hasGenres) t.seriesWithGenres++;
    rows.push({ id: dto.id, name: dto.name, episodes: eps.length, hasDescription, hasGenres, titledPct: pct(titled, eps.length), describedPct: pct(described, eps.length) });
  }
  // Películas: el título siempre es real; cuenta la sinopsis (y los géneros) como en las series.
  for (const m of library.listMovies()) {
    t.series++; t.episodes++; t.episodesTitled++;
    if (m.description) { t.seriesWithDescription++; t.episodesDescribed++; }
    if (m.genres.length) t.seriesWithGenres++;
    rows.push({ id: m.id, name: `${m.title} (película)`, episodes: 1, hasDescription: !!m.description, hasGenres: m.genres.length > 0, titledPct: 100, describedPct: m.description ? 100 : 0 });
  }
  rows.sort((a, b) => a.titledPct + a.describedPct - (b.titledPct + b.describedPct) || a.name.localeCompare(b.name));
  return { totals: t, series: rows, generatedAt: Date.now() };
}
