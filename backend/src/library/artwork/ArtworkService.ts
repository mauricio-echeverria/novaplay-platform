import { ArtworkResolver, type RejectedImage } from './ArtworkResolver.js';
import { seasonFileName } from './FrameArtworkService.js';
import { GeneratedArtworkService } from './GeneratedArtworkService.js';
import { GeneratedStore } from './GeneratedStore.js';
import fs from 'node:fs/promises';

type ArtworkSource = 'local' | 'generated' | 'tmdb' | 'none';

/** Referencia interna a un archivo. `root` indica la raíz permitida para servirlo. */
export interface FileRef {
  path: string;
  root: 'media' | 'generated';
  /** Cambia solo si cambia el contenido: se usa como ?v= de la URL (cacheable y estable). */
  version: string;
}

export interface ArtworkInput {
  seriesId: string;
  seriesDir: string;
  /** Nombres con los que puede llamarse el archivo de la carátula (carpeta, título de metadata.json…). */
  names: string[];
  /** Nombre que se imprime en la carátula generada. */
  displayName: string;
  /** Temporadas presentes y sus carpetas (para season-poster.*). */
  seasons: Array<{ number: number; dirs: string[] }>;
}

export interface ResolvedArtwork {
  poster?: FileRef;
  backdrop?: FileRef;
  logo?: FileRef;
  seasonPosters: Map<number, FileRef>;
  hasCustomPoster: boolean;
  hasCustomBackdrop: boolean;
  /** Origen del poster. */
  source: ArtworkSource;
  /** Imágenes locales rechazadas (formato/proporción/tamaño), para informar al usuario. */
  rejected: RejectedImage[];
  /** Qué falta y puede generarse a partir de los vídeos (lo consume el pipeline multimedia). */
  want: { poster: boolean; backdrop: boolean; seasons: number[] };
}

const versionOf = (img: { size: number; mtimeMs: number }) => `${img.size.toString(36)}-${Math.floor(img.mtimeMs).toString(36)}`;

/**
 * Fachada con la prioridad definitiva:
 *   poster:   1) local del usuario  2) generado desde fotogramas (poster.jpg)  3) SVG tipográfico
 *   backdrop: 1) local del usuario  2) generado desde fotogramas (backdrop.jpg)
 * Lo local nunca se sobrescribe; lo generado vive en data/generated-artwork/ (media/ es solo lectura).
 */
export class ArtworkService {
  private readonly last = new Map<string, ResolvedArtwork>();

  constructor(
    private readonly resolver: ArtworkResolver,
    readonly store: GeneratedStore,
    private readonly svg: GeneratedArtworkService,
    private readonly log: (msg: string) => void = () => undefined,
  ) {}

  get generatedDir(): string {
    return this.store.root;
  }

  private async generatedRef(seriesId: string, name: string): Promise<FileRef | undefined> {
    const file = this.store.file(seriesId, name);
    try {
      const st = await fs.stat(file);
      return st.isFile() && st.size > 0 ? { path: file, root: 'generated', version: `g${Math.floor(st.mtimeMs).toString(36)}` } : undefined;
    } catch {
      return undefined;
    }
  }

  async resolve(input: ArtworkInput): Promise<ResolvedArtwork> {
    const local = await this.resolver.resolve(input.seriesDir, input.names);
    // Prioridad 2: lo descargado de TMDB y aprobado gana a lo local (el original de media/ queda intacto).
    const origin = this.store.readMeta(input.seriesId)?.origin ?? {};
    const tmdb = (item: string) => origin[item]?.kind === 'tmdb' && origin[item]?.approved !== false;
    const rejected = [...local.rejected];

    // Posters de temporada: season-poster.* dentro de la carpeta de cada temporada.
    const localSeason = new Map<number, FileRef>();
    for (const s of input.seasons) {
      for (const dir of s.dirs) {
        const { poster, rejected: rej } = await this.resolver.resolveSeasonPoster(dir);
        for (const r of rej) rejected.push({ ...r, file: `${dir.split('/').pop()}/${r.file}` });
        if (poster) {
          localSeason.set(s.number, { path: poster.path, root: 'media', version: versionOf(poster) });
          break;
        }
      }
    }

    const result: ResolvedArtwork = {
      seasonPosters: new Map(localSeason),
      hasCustomPoster: !!local.poster,
      hasCustomBackdrop: !!local.backdrop,
      source: 'none',
      rejected,
      want: {
        poster: !local.poster,
        backdrop: !local.backdrop,
        // Posters de temporada generados solo si hay varias temporadas (con una basta el poster de la serie).
        seasons: input.seasons.length > 1 ? input.seasons.map((s) => s.number).filter((n) => !localSeason.has(n)) : [],
      },
    };

    if (local.logo) result.logo = { path: local.logo.path, root: 'media', version: versionOf(local.logo) };
    if (tmdb('logo')) result.logo = (await this.generatedRef(input.seriesId, 'logo.png')) ?? result.logo;
    const tmdbBackdrop = tmdb('backdrop') ? await this.generatedRef(input.seriesId, 'backdrop.jpg') : undefined;
    if (tmdbBackdrop) result.backdrop = tmdbBackdrop;
    else if (local.backdrop) result.backdrop = { path: local.backdrop.path, root: 'media', version: versionOf(local.backdrop) };
    else result.backdrop = await this.generatedRef(input.seriesId, 'backdrop.jpg');

    const tmdbPoster = tmdb('poster') ? await this.generatedRef(input.seriesId, 'poster.jpg') : undefined;
    if (tmdbPoster) {
      result.poster = tmdbPoster;
      result.source = 'tmdb';
    } else if (local.poster) {
      result.poster = { path: local.poster.path, root: 'media', version: versionOf(local.poster) };
      result.source = 'local';
    } else {
      result.poster = await this.generatedRef(input.seriesId, 'poster.jpg');
      if (!result.poster) {
        try {
          const svg = await this.svg.ensureSvg(input.seriesId, input.displayName);
          result.poster = { path: svg.path, root: 'generated', version: svg.version };
        } catch (err) {
          this.log(`No se pudo generar la carátula de "${input.displayName}": ${(err as Error).message}`);
        }
      }
      if (result.poster) result.source = 'generated';
    }

    for (const s of input.seasons) {
      if (!tmdb(`season-${String(s.number).padStart(2, '0')}`)) continue;
      const ref = await this.generatedRef(input.seriesId, seasonFileName(s.number));
      if (ref) result.seasonPosters.set(s.number, ref);
    }
    for (const n of result.want.seasons) {
      const ref = await this.generatedRef(input.seriesId, seasonFileName(n));
      if (ref) result.seasonPosters.set(n, ref);
    }

    this.last.set(input.seriesId, result);
    return result;
  }

  /** Tras un escaneo completo: elimina assets generados de series desaparecidas o que ya tienen versión local. */
  async retainOnly(seriesIds: Set<string>): Promise<void> {
    for (const id of this.last.keys()) if (!seriesIds.has(id)) this.last.delete(id);
    await this.store.pruneSeries(seriesIds).catch(() => undefined);
    for (const [id, r] of this.last) {
      try {
        const present = new Set(await fs.readdir(this.store.dir(id)));
        const wanted = new Set(r.want.seasons.map(seasonFileName));
        const drop: string[] = [];
        const own = this.store.readMeta(id)?.origin ?? {};
        const keep = (item: string) => own[item]?.kind === 'tmdb';
        if (keep('poster')) drop.push('poster.svg');
        else if (r.hasCustomPoster) drop.push('poster.jpg', 'poster.svg');
        else if (r.poster?.path.endsWith('.jpg')) drop.push('poster.svg'); // ya hay poster generado: el SVG sobra
        if (r.hasCustomBackdrop && !keep('backdrop')) drop.push('backdrop.jpg');
        for (const f of present) if (/^season-\d+\.jpg$/.test(f) && !wanted.has(f) && !keep(f.replace('.jpg', ''))) drop.push(f);
        for (const f of drop) if (present.has(f)) await this.store.remove(this.store.file(id, f));
      } catch {
        /* limpieza best-effort (la carpeta puede no existir aún) */
      }
    }
  }
}

export function createArtworkService(generatedDir: string, log?: (msg: string) => void): ArtworkService {
  const store = new GeneratedStore(generatedDir);
  return new ArtworkService(new ArtworkResolver(), store, new GeneratedArtworkService(store), log);
}
