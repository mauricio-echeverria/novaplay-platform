import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { movieId, movieKey, movieMediaId } from '../src/library/ids.js';
import { pickMainFile } from '../src/library/movieScanner.js';
import { sanitizeMetadata } from '../src/library/metadata/local.js';
import { Db } from '../src/persistence/db.js';
import { ProfileService, type EpisodeLookup } from '../src/profiles/ProfileService.js';
import { buildIntegrity } from '../src/monitoring/integrity.js';
import { buildAdminLibrary } from '../src/monitoring/libraryAdmin.js';
import { MetadataStore } from '../src/library/metadata/MetadataStore.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
/** Las películas viven en `<raíz>/peliculas`; las series en `<raíz>/serie` (el helper escribe relativo a esta última). */
async function setup(files: Record<string, string | Buffer>) {
  const l = await makeTempLibrary(files);
  cleanups.push(l.cleanup);
  const a = await makeApp(l.mediaRoot);
  await a.library.refresh();
  return { ...l, ...a };
}
const M = (rel: string) => `../peliculas/${rel}`;

describe('Movie Scanner', () => {
  it('película suelta en media/peliculas: entidad independiente, no serie', async () => {
    const { library } = await setup({ [M('Summer Wars.mp4')]: 'x'.repeat(10), 'Una Serie/S01E01.mp4': 'x' });
    expect(library.listMovies()).toHaveLength(1);
    const m = library.listMovies()[0]!;
    expect(m.title).toBe('Summer Wars');
    expect(m.available).toBe(true);
    expect(library.listSeries().map((s) => s.name)).toEqual(['Una Serie']); // nunca como serie
    expect(library.getStats()).toMatchObject({ movieCount: 1, seriesCount: 1, episodeCount: 1 });
    expect(library.getIssues().some((i) => i.kind === 'movie-extra' && /organízala/.test(i.message))).toBe(true);
  });

  it('película organizada en carpeta «Título (Año)»: año del nombre y metadata.json', async () => {
    const { library } = await setup({
      [M('Wolf Children (2012)/movie.mp4')]: 'x',
      [M('Wolf Children (2012)/metadata.json')]: JSON.stringify({ title: 'Los niños lobo', director: 'Mamoru Hosoda', releaseDate: '2012-07-21', genres: ['Fantasía'] }),
    });
    const m = library.listMovies()[0]!;
    expect(m).toMatchObject({ title: 'Los niños lobo', year: 2012, director: 'Mamoru Hosoda', releaseDate: '2012-07-21', fileName: 'movie.mp4' });
  });

  it('ID estable: no cambia al organizar el archivo suelto en su carpeta', async () => {
    const a = await setup({ [M('Summer Wars.mp4')]: 'xyz' });
    const before = a.library.listMovies()[0]!;
    const root = path.join(a.root, 'peliculas');
    await fs.mkdir(path.join(root, 'Summer Wars (2009)'));
    await fs.rename(path.join(root, 'Summer Wars.mp4'), path.join(root, 'Summer Wars (2009)', 'movie.mp4'));
    await a.library.refresh();
    const after = a.library.listMovies()[0]!;
    expect(after.id).toBe(before.id);
    expect(after.mediaId).toBe(before.mediaId);
    expect(after.id).toBe(movieId(movieKey('Summer Wars')));
    expect(after.mediaId).toBe(movieMediaId(after.id));
    expect(after.year).toBe(2009);
  });

  it('archivo vacío: se lista como no disponible y no genera trabajos; /api/stream responde 422', async () => {
    const { library, app } = await setup({ [M('Vacia (2020)/movie.mp4')]: '' });
    const m = library.listMovies()[0]!;
    expect(m.available).toBe(false);
    expect(m.playable).toBe(false);
    await request(app).get(`/api/stream/${m.mediaId}`).expect(422);
  });

  it('tráilers/extras y versiones alternativas se conservan sin listarse; la principal es determinista', async () => {
    const { library } = await setup({
      [M('Peli (2001)/movie.mp4')]: 'x',
      [M('Peli (2001)/Peli 480p.mp4')]: 'xxxxxxxxxxxx', // más grande: no gana por tamaño
      [M('Peli (2001)/Trailers/avance.mp4')]: 'x',
      [M('Peli (2001)/Peli - trailer.mp4')]: 'x',
    });
    expect(library.listMovies()).toHaveLength(1);
    const m = library.listMovies()[0]!;
    expect(m.fileName).toBe('movie.mp4');
    expect(m.alternateCount).toBe(1);
    const kinds = library.getIssues().filter((i) => i.series === 'Peli').map((i) => i.kind).sort();
    expect(kinds).toEqual(['duplicate-episode', 'movie-extra', 'movie-extra']);
  });

  it('pickMainFile: aprobada > movie.* > alfabético', () => {
    const f = (name: string) => ({ abs: name, rel: name, name, extra: false, size: 1, mtimeMs: 0 });
    expect(pickMainFile([f('b.mp4'), f('a.mp4')])!.name).toBe('a.mp4');
    expect(pickMainFile([f('a.mp4'), f('movie.mkv')])!.name).toBe('movie.mkv');
    expect(pickMainFile([f('a.mp4'), f('movie.mkv')], 'a.mp4')!.name).toBe('a.mp4');
  });

  it('dos películas con el mismo título: la segunda se omite y se reporta (sin borrar nada)', async () => {
    const { library } = await setup({ [M('Dup (2010)/movie.mp4')]: 'x', [M('Dup.mp4')]: 'xx' });
    expect(library.listMovies()).toHaveLength(1);
    expect(library.getIssues().some((i) => i.kind === 'duplicate-episode')).toBe(true);
  });

  it('sin carpeta media/peliculas el catálogo de películas está vacío y las series no cambian', async () => {
    const { library } = await setup({ 'Serie/S01E01.mp4': 'x' });
    expect(library.listMovies()).toEqual([]);
    expect(library.getStats().seriesCount).toBe(1);
  });
});

describe('API de películas y streaming', () => {
  it('/api/movies, detalle, 404, imagen generada y HTTP Range sobre el medio', async () => {
    const body = 'abcdefghijklmnopqrstuvwxyz'.repeat(40);
    const { app, library } = await setup({ [M('Peli (2010)/movie.mp4')]: body });
    const list = await request(app).get('/api/movies').expect(200);
    expect(list.body.movies).toHaveLength(1);
    const m = list.body.movies[0];
    expect(m).not.toHaveProperty('absPath');
    expect(JSON.stringify(m)).not.toContain(library.mediaRoot);
    await request(app).get(`/api/movies/${m.id}`).expect(200);
    await request(app).get('/api/movies/aaaaaaaaaaaa').expect(404);
    await request(app).get('/api/movies/no-valido').expect(400);
    const r = await request(app).get(`/api/stream/${m.mediaId}`).set('Range', 'bytes=10-19').expect(206);
    expect(r.headers['content-range']).toBe(`bytes 10-19/${body.length}`);
    expect(r.body.toString()).toBe(body.slice(10, 20));
    // El medio también se consulta como «episodio» marcado como película (reproductor único).
    const ep = await request(app).get(`/api/episodes/${m.mediaId}`).expect(200);
    expect(ep.body).toMatchObject({ movie: true, seriesId: m.id, previousEpisodeId: null, nextEpisodeId: null });
  });

  it('un archivo fuera de la raíz de películas no se sirve (symlink)', async () => {
    const { app, root } = await setup({ [M('Peli (2010)/movie.mp4')]: 'x', 'x/otro.txt': 'secreto' });
    const outside = path.join(root, 'serie', 'x', 'otro.txt');
    const dir = path.join(root, 'peliculas', 'Mala (2011)');
    await fs.mkdir(dir, { recursive: true });
    await fs.symlink(outside, path.join(dir, 'movie.mp4'));
    const { app: app2, library } = await makeApp(path.join(root, 'serie'));
    await library.refresh();
    const mala = library.listMovies().find((m) => m.title === 'Mala');
    if (mala) await request(app2).get(`/api/stream/${mala.mediaId}`).expect((res) => expect([403, 404]).toContain(res.status));
    expect(app).toBeTruthy();
  });

  it('búsqueda local de películas: título, original, director y año', async () => {
    const { app } = await setup({
      [M('Peli (2010)/movie.mp4')]: 'x',
      [M('Peli (2010)/metadata.json')]: JSON.stringify({ title: 'Mi película', originalTitle: 'おおかみ', director: 'Hosoda', genres: ['Drama'] }),
    });
    for (const q of ['mi pelicula', 'hosoda', 'drama', '2010']) {
      const r = await request(app).get('/api/search/movies').query({ q }).expect(200);
      expect(r.body.results).toHaveLength(1);
    }
    expect((await request(app).get('/api/search/movies').query({ q: 'inexistente' })).body.results).toHaveLength(0);
  });
});

describe('metadatos de cine', () => {
  it('sanitizeMetadata acepta director, país y fecha válida; descarta la fecha inválida', () => {
    expect(sanitizeMetadata({ director: ' H ', country: 'Japón', releaseDate: '2012-07-21' })).toMatchObject({ director: 'H', country: 'Japón', releaseDate: '2012-07-21' });
    expect(sanitizeMetadata({ releaseDate: '21/07/2012' }).releaseDate).toBeUndefined();
  });

  it('MetadataStore localiza la carpeta de una película por su ID (editor del Control Center)', async () => {
    const { root } = await setup({ [M('Peli (2010)/movie.mp4')]: 'x' });
    const store = new MetadataStore(path.join(root, 'serie'), path.join(root, 'hist'), Date.now, path.join(root, 'peliculas'));
    expect(await store.seriesDir(movieId(movieKey('Peli (2010)')))).toBe(path.join(root, 'peliculas', 'Peli (2010)'));
  });
});

describe('Control Center: integridad y biblioteca incluyen películas', () => {
  it('detecta vacías y metadatos incompletos; el listado marca kind=movie', async () => {
    const { library } = await setup({ [M('Vacia (2020)/movie.mp4')]: '', [M('Ok (2020)/movie.mp4')]: 'x' });
    const rep = await buildIntegrity(library, async () => null);
    expect(rep.totals.empty).toBe(1);
    expect(rep.items.some((i) => i.kind === 'invalid-metadata' && /Metadatos incompletos/.test(i.message))).toBe(true);
    expect(rep.series.some((s) => s.name === 'Vacia (película)')).toBe(true);
    const lib = await buildAdminLibrary(library);
    expect(lib.series.filter((s) => s.kind === 'movie')).toHaveLength(2);
    expect(lib.totals.movies).toBe(2);
  });
});

describe('perfiles: favoritos, progreso e historial de películas', () => {
  const MOVIE_ID = movieId(movieKey('Summer Wars'));
  const MEDIA = movieMediaId(MOVIE_ID);
  const EPS: Record<string, EpisodeLookup> = { [MEDIA]: { seriesId: MOVIE_ID, seriesName: 'Summer Wars', season: 1, number: 1, title: 'Summer Wars', durationSeconds: 6853 } };
  const make = () => {
    const db = new Db(':memory:');
    let clock = 1_700_000_000_000;
    const svc = new ProfileService({ db, now: () => clock++, seriesExists: (id) => id === MOVIE_ID || id === 's1', lookupEpisode: (id) => EPS[id] ?? null });
    return { db, svc };
  };
  const look = { avatar: 'nova', color: '#7c3aed' };

  it('favorita, progreso y reanudación entre dispositivos; aislamiento entre perfiles', async () => {
    const { svc } = make();
    const a = await svc.create({ name: 'Ana', ...look });
    const b = await svc.create({ name: 'Beto', ...look });
    const tokens = new Map<string, string>();
    tokens.set(a.id, (await svc.select(a.id, undefined, 'device-tv-aaaa', 'ip1')).token);
    await svc.select(a.id, undefined, 'device-iphone-bb', 'ip2');
    tokens.set(b.id, (await svc.select(b.id, undefined, 'device-beto-ccc', 'ip3')).token);
    svc.addFavorite(a.id, MOVIE_ID);
    const ctx = (id: string) => svc.authenticate(tokens.get(id))!;
    svc.recordProgress(ctx(a.id), { seq: 1, type: 'tick', state: 'playing', position: 1800, duration: 6853, deviceId: 'device-tv-aaaa', episodeId: MEDIA, playbackId: 'pb-tv-000001' } as never);
    const fromPhone = svc.state(a.id);
    expect(fromPhone.favorites.map((f) => f.seriesId)).toEqual([MOVIE_ID]);
    expect(fromPhone.progress[0]).toMatchObject({ episodeId: MEDIA, seriesId: MOVIE_ID, seriesName: 'Summer Wars', position: 1800 });
    expect(svc.state(b.id).favorites).toEqual([]);
    expect(svc.state(b.id).progress).toEqual([]);
  });
});
