/**
 * Cliente mínimo de la API oficial de TMDB (v3, Bearer "API Read Access Token").
 * - El token solo vive en memoria del servidor: nunca se registra, serializa ni envía al navegador.
 * - Limitador de ritmo (por defecto 8 peticiones/s, muy por debajo del tope de TMDB) y reintento ante 429 respetando Retry-After.
 * - Este es el ÚNICO punto del proyecto que habla con Internet, y solo para descargar metadatos/imágenes.
 */
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

export type TmdbMedia = 'tv' | 'movie';

export interface TmdbSearchHit {
  id: number;
  mediaType: TmdbMedia;
  title: string;
  originalTitle: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  originalLanguage: string;
  popularity: number;
  voteCount: number;
}

export interface TmdbImage {
  filePath: string;
  width: number;
  height: number;
  aspectRatio: number;
  /** ISO 639-1 o null (= sin texto/idioma neutro). */
  language: string | null;
  voteAverage: number;
  voteCount: number;
}

export interface TmdbImages {
  posters: TmdbImage[];
  backdrops: TmdbImage[];
  logos: TmdbImage[];
}

export class TmdbError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface TmdbClientOptions {
  token: string | null;
  apiBase?: string;
  imageBase?: string;
  /** Peticiones por segundo. */
  rate?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

type Json = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export class TmdbClient {
  private readonly apiBase: string;
  private readonly imageBase: string;
  private readonly minGapMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private nextSlot = 0;
  /** Caché en memoria (TTL 10 min) para no repetir búsquedas al navegar el Studio. */
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  requests = 0;

  constructor(private readonly opts: TmdbClientOptions) {
    this.apiBase = opts.apiBase ?? TMDB_API_BASE;
    this.imageBase = opts.imageBase ?? TMDB_IMAGE_BASE;
    this.minGapMs = Math.ceil(1000 / Math.max(1, opts.rate ?? 8));
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  get configured(): boolean {
    return !!this.opts.token;
  }

  private async slot(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + this.minGapMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  private async send(url: string, accept: string, attempt = 0): Promise<Response> {
    if (!this.opts.token) throw new TmdbError(503, 'TMDB no está configurado (falta TMDB_READ_ACCESS_TOKEN).');
    await this.slot();
    this.requests++;
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${this.opts.token}`, Accept: accept }, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      if (attempt < 2) return this.send(url, accept, attempt + 1);
      throw new TmdbError(502, `No se pudo contactar con TMDB (${(err as Error).name}).`);
    }
    if (res.status === 429 && attempt < 3) {
      const wait = Math.min(10, Math.max(1, Number(res.headers.get('retry-after')) || 2));
      await res.arrayBuffer().catch(() => undefined);
      await new Promise((r) => setTimeout(r, wait * 1000));
      return this.send(url, accept, attempt + 1);
    }
    if (res.status >= 500 && attempt < 2) {
      await res.arrayBuffer().catch(() => undefined);
      return this.send(url, accept, attempt + 1);
    }
    if (res.status === 401) throw new TmdbError(401, 'TMDB rechazó las credenciales (revisa TMDB_READ_ACCESS_TOKEN).');
    if (!res.ok) throw new TmdbError(res.status === 404 ? 404 : 502, `TMDB respondió ${res.status}.`);
    return res;
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const url = `${this.apiBase}${path}${qs.size ? `?${qs}` : ''}`;
    const hit = this.cache.get(url);
    if (hit && Date.now() - hit.at < 600_000) return hit.value as T;
    const value = (await (await this.send(url, 'application/json')).json()) as T;
    this.cache.set(url, { at: Date.now(), value });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
    return value;
  }

  async search(media: TmdbMedia, query: string, year: number | undefined, language: string): Promise<TmdbSearchHit[]> {
    const r = await this.get<{ results?: Json[] }>(`/search/${media}`, {
      query, language, include_adult: 'false', ...(year ? (media === 'tv' ? { first_air_date_year: year } : { year }) : {}),
    });
    return (r.results ?? []).map((x) => toHit(x, media));
  }

  async details(media: TmdbMedia, id: number, language: string): Promise<TmdbSearchHit & { alternativeTitles: string[] }> {
    const r = await this.get<Json>(`/${media}/${id}`, { language, append_to_response: 'alternative_titles' });
    const alt = (r.alternative_titles as Json | undefined)?.[media === 'tv' ? 'results' : 'titles'];
    return { ...toHit(r, media), alternativeTitles: Array.isArray(alt) ? (alt as Json[]).map((a) => str(a.title)).filter(Boolean) : [] };
  }

  /** Todas las imágenes (sin filtrar por idioma; se filtra en el servicio). */
  async images(media: TmdbMedia, id: number): Promise<TmdbImages> {
    const r = await this.get<Json>(`/${media}/${id}/images`, { include_image_language: 'ja,en,es,null' });
    const list = (v: unknown): TmdbImage[] =>
      Array.isArray(v)
        ? (v as Json[]).map((i) => ({
            filePath: str(i.file_path), width: num(i.width), height: num(i.height), aspectRatio: num(i.aspect_ratio),
            language: typeof i.iso_639_1 === 'string' ? i.iso_639_1 : null, voteAverage: num(i.vote_average), voteCount: num(i.vote_count),
          })).filter((i) => i.filePath.startsWith('/') && i.width > 0 && i.height > 0)
        : [];
    return { posters: list(r.posters), backdrops: list(r.backdrops), logos: list(r.logos) };
  }

  async seasonPosters(id: number): Promise<Array<{ season: number; posterPath: string | null }>> {
    const r = await this.get<Json>(`/tv/${id}`, { language: 'en-US' });
    return Array.isArray(r.seasons) ? (r.seasons as Json[]).map((s) => ({ season: num(s.season_number), posterPath: typeof s.poster_path === 'string' ? s.poster_path : null })) : [];
  }

  /** Descarga el binario de una imagen del CDN de TMDB (size: w500, w780, w1280, original…). No lleva credenciales. */
  async download(size: string, filePath: string): Promise<Buffer> {
    if (!/^\/[A-Za-z0-9_-]+\.(jpg|png|svg)$/.test(filePath)) throw new TmdbError(400, 'Ruta de imagen inválida.');
    if (!/^(w\d{2,4}|original)$/.test(size)) throw new TmdbError(400, 'Tamaño de imagen inválido.');
    await this.slot();
    this.requests++;
    const res = await this.fetchImpl(`${this.imageBase}/${size}${filePath}`, { signal: AbortSignal.timeout(this.timeoutMs * 2) }).catch((e: Error) => {
      throw new TmdbError(502, `No se pudo descargar la imagen (${e.name}).`);
    });
    if (!res.ok) throw new TmdbError(res.status === 404 ? 404 : 502, `El CDN de TMDB respondió ${res.status}.`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > 40 * 1024 * 1024) throw new TmdbError(413, 'Imagen demasiado grande.');
    return Buffer.from(await res.arrayBuffer());
  }
}

function toHit(x: Json, media: TmdbMedia): TmdbSearchHit {
  const date = str(media === 'tv' ? x.first_air_date : x.release_date);
  const y = Number(date.slice(0, 4));
  return {
    id: num(x.id), mediaType: media, title: str(media === 'tv' ? x.name : x.title), originalTitle: str(media === 'tv' ? x.original_name : x.original_title),
    year: Number.isFinite(y) && y > 1800 ? y : null, overview: str(x.overview), posterPath: typeof x.poster_path === 'string' ? x.poster_path : null,
    originalLanguage: str(x.original_language), popularity: num(x.popularity), voteCount: num(x.vote_count),
  };
}
