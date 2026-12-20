import { createHash } from 'node:crypto';

/** macOS entrega nombres en NFD; normalizamos a NFC para que los IDs no dependan del sistema de archivos. */
export function normalizeName(name: string): string {
  return name.normalize('NFC');
}

/** ID estable de 12 hex derivado del contenido lógico (no de rutas absolutas ni de mtime). */
function stableId(...parts: Array<string | number>): string {
  return createHash('sha1')
    .update(parts.map((p) => normalizeName(String(p))).join('\u0000'))
    .digest('hex')
    .slice(0, 12);
}

export const ID_PATTERN = /^[a-f0-9]{12}$/;

export const seriesId = (folderName: string) => stableId('series', folderName);
export const seasonId = (series: string, season: number) => stableId('season', series, season);

/**
 * ID de episodio: serie + temporada + número. NO depende de la ruta, así que mover/renombrar archivos
 * (p. ej. al reorganizar en "Season 01/S01E01.mp4") no cambia el ID ni pierde el progreso.
 */
export const episodeId = (series: string, season: number, number: number) => stableId('episode', series, season, number);

/** Esquema anterior (basado en la ruta relativa). Solo se usa para migrar el progreso tras reorganizar. */
export const legacyEpisodeId = (series: string, relPath: string) => stableId('episode', series, relPath);

/**
 * Películas: la clave es el título SIN el año final «(2009)», así que el ID no cambia al organizar
 * `Summer Wars.mp4` → `Summer Wars (2009)/movie.mp4`. El ID del medio reproducible = episodio 1 de ese contenedor.
 */
export const movieKey = (name: string) => normalizeName(name).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\s*\((?:19|20)\d{2}\)\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
export const movieId = (key: string) => stableId('movie', key);
export const movieMediaId = (id: string) => episodeId(id, 1, 1);
