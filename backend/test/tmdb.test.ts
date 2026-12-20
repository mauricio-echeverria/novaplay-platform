import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/security/password.js';
import { judge, scoreHit } from '../src/library/artwork/tmdb/matching.js';
import { TmdbClient } from '../src/library/artwork/tmdb/TmdbClient.js';
import { JPEG, makeApp, makeImage, makeTempLibrary } from './helpers.js';

const TOKEN = 'SECRETTOKEN-xyz';
const PW = 'correct horse battery';

/** Servidor TMDB falso: valida el Bearer y sirve resultados/imagenes sintéticos. */
async function fakeTmdb() {
  const poster = await makeImage(1000, 1500, 'jpeg');
  const backdrop = await makeImage(1920, 1080, 'jpeg');
  const landscapeAsPoster = await makeImage(1500, 1000, 'jpeg');
  const flat = await sharp({ create: { width: 1000, height: 1500, channels: 3, background: '#222' } }).jpeg().toBuffer();
  const logo = await sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
  const hits: string[] = [];
  const results: Record<string, unknown[]> = {
    Another: [
      { id: 1, name: 'Another', original_name: 'Another', first_air_date: '2012-01-10', poster_path: '/p1.jpg', vote_count: 900 },
      { id: 2, name: 'Another', original_name: 'Another', first_air_date: '2005-03-01', poster_path: '/p2.jpg', vote_count: 20 },
    ],
    'Sin Año': [
      { id: 10, name: 'Sin Año', original_name: 'Sin Año', first_air_date: '2001-01-01', vote_count: 1 },
      { id: 11, name: 'Sin Año', original_name: 'Sin Año', first_air_date: '2015-01-01', vote_count: 1 },
    ],
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    hits.push(`${req.headers.authorization ? 'auth' : 'noauth'} ${url.pathname}`);
    const json = (o: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(o));
    const img = (b: Buffer, t: string) => res.setHeader('content-type', t).end(b);
    if (url.pathname.startsWith('/img/')) {
      const f = url.pathname.split('/').pop()!;
      if (f === 'poster.jpg') return img(poster, 'image/jpeg');
      if (f === 'back.jpg') return img(backdrop, 'image/jpeg');
      if (f === 'wrong.jpg') return img(landscapeAsPoster, 'image/jpeg');
      if (f === 'flat.jpg') return img(flat, 'image/jpeg');
      if (f === 'logo.png') return img(logo, 'image/png');
      if (f === 'junk.jpg') return img(Buffer.from('not an image'), 'image/jpeg');
      res.statusCode = 404;
      return res.end();
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.statusCode = 401;
      return json({});
    }
    if (url.pathname === '/search/tv') return json({ results: results[url.searchParams.get('query')!] ?? [] });
    if (url.pathname === '/tv/1' || url.pathname === '/tv/2') return json({ id: Number(url.pathname.slice(4)), name: 'Another', original_name: 'Another', first_air_date: url.pathname === '/tv/1' ? '2012-01-10' : '2005-03-01', alternative_titles: { results: [] } });
    if (url.pathname === '/tv/1/images')
      return json({
        posters: [
          { file_path: '/poster.jpg', width: 1000, height: 1500, aspect_ratio: 0.667, iso_639_1: 'en', vote_average: 5, vote_count: 10 },
          { file_path: '/wrong.jpg', width: 1500, height: 1000, aspect_ratio: 1.5, iso_639_1: 'en', vote_average: 9, vote_count: 10 },
          { file_path: '/small.jpg', width: 200, height: 300, aspect_ratio: 0.667, iso_639_1: 'es', vote_average: 9, vote_count: 10 },
        ],
        backdrops: [{ file_path: '/back.jpg', width: 1920, height: 1080, aspect_ratio: 1.778, iso_639_1: null, vote_average: 6, vote_count: 3 }],
        logos: [{ file_path: '/logo.png', width: 600, height: 200, aspect_ratio: 3, iso_639_1: 'en', vote_average: 5, vote_count: 2 }],
      });
    res.statusCode = 404;
    json({});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, hits, poster, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe('matching', () => {
  const hit = (id: number, name: string, year: number) => ({ id, mediaType: 'tv' as const, title: name, originalTitle: name, year, overview: '', posterPath: null, originalLanguage: 'ja', popularity: 1, voteCount: 100 });
  it('distingue un remake por el año', () => {
    const q = { names: ['Another'], year: 2012 };
    const j = judge([scoreHit(hit(1, 'Another', 2012), q), scoreHit(hit(2, 'Another', 2005), q)], q);
    expect(j.verdict).toBe('confident');
    expect(j.best!.id).toBe(1);
  });
  it('nunca autoselecciona si hay dos títulos iguales y no hay año', () => {
    const q = { names: ['Another'] };
    expect(judge([scoreHit(hit(1, 'Another', 2012), q), scoreHit(hit(2, 'Another', 2005), q)], q).verdict).toBe('ambiguous');
  });
  it('sin parecido razonable no hay coincidencia', () => {
    const q = { names: ['Another'], year: 2012 };
    expect(judge([scoreHit(hit(3, 'Totally Different Show', 1990), q)], q).verdict).toBe('ambiguous');
    expect(judge([], q).verdict).toBe('none');
  });
});

describe('TMDB: coincidencia, descarga local y prioridad', () => {
  let tmdb: Awaited<ReturnType<typeof fakeTmdb>>;
  let lib: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let jar = '';
  let csrf = '';
  let sid = '';
  let noYearId = '';
  /** apply() pide un refresco en segundo plano; dos pasadas garantizan que el catálogo ya refleja lo último escrito. */
  const settle = async () => {
    await h.library.refresh();
    await h.library.refresh();
  };
  const get = (p: string) => request(h.app).get(`/api/admin/${p}`).set('Cookie', jar);
  const send = (m: 'post' | 'delete', p: string, body: object = {}) => request(h.app)[m](`/api/admin/${p}`).set('Cookie', jar).set('X-CSRF-Token', csrf).send({ confirm: true, ...body });

  beforeAll(async () => {
    tmdb = await fakeTmdb();
    lib = await makeTempLibrary({
      'Another/Season 01/S01E01.mp4': 'x',
      'Another/metadata.json': JSON.stringify({ title: 'Another', year: 2012, contentType: 'anime' }),
      'Sin Año/Season 01/S01E01.mp4': 'y',
      'Sin Año/metadata.json': JSON.stringify({ title: 'Sin Año', contentType: 'anime' }),
    });
    await fs.writeFile(path.join(lib.mediaRoot, 'Another', 'poster.jpg'), JPEG); // portada local válida
    h = await makeApp(lib.mediaRoot, { env: { TMDB_READ_ACCESS_TOKEN: TOKEN, TMDB_API_BASE: tmdb.base, TMDB_IMAGE_BASE: `${tmdb.base}/img` } });
    await fs.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword(PW) }), { mode: 0o600 });
    const ok = await request(h.app).post('/api/admin/auth/login').send({ password: PW });
    jar = (ok.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    csrf = ok.body.csrfToken ?? '';
    for (const s of h.library.listSeries()) (s.name === 'Another' ? (sid = s.id) : (noYearId = s.id));
  });
  afterAll(async () => {
    await tmdb.close();
    await lib.cleanup();
  });

  it('estado: configurado y sin exponer el token', async () => {
    const r = await get('artwork/tmdb/status');
    expect(r.body.configured).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain(TOKEN);
  });

  it('búsqueda por año elige el remake correcto y NO persiste nada sola', async () => {
    const r = await get(`artwork/${sid}/tmdb/search`);
    expect(r.status).toBe(200);
    expect(r.body.verdict).toBe('confident');
    expect(r.body.results[0].id).toBe(1);
    expect(r.body.current).toBeNull();
    expect((await get(`artwork/${sid}/tmdb/match`)).body.match).toBeNull();
  });

  it('un título sin año con dos candidatos es ambiguo', async () => {
    expect((await get(`artwork/${noYearId}/tmdb/search`)).body.verdict).toBe('ambiguous');
  });

  it('no se piden imágenes sin una coincidencia confirmada', async () => {
    expect((await get(`artwork/${sid}/tmdb/images`)).status).toBe(409);
  });

  it('confirmar coincidencia, listar solo candidatas válidas y servir la miniatura por el servidor local', async () => {
    expect((await send('post', `artwork/${sid}/tmdb/match`, { tmdbId: 1, mediaType: 'tv' })).status).toBe(200);
    const imgs = await get(`artwork/${sid}/tmdb/images`);
    expect(imgs.body.posters.map((p: { filePath: string }) => p.filePath)).toEqual(['/poster.jpg']); // sin apaisada ni minúscula
    expect(imgs.body.backdrops[0].textless).toBe(true);
    expect(imgs.body.posters[0].previewUrl.startsWith('/api/admin/artwork/')).toBe(true);
    const pv = await get(`artwork/${sid}/tmdb/preview?kind=poster&path=${encodeURIComponent('/poster.jpg')}`);
    expect(pv.status).toBe(200);
    expect(pv.headers['content-type']).toMatch(/image\/jpeg/);
    expect((await get(`artwork/${sid}/tmdb/preview?kind=poster&path=${encodeURIComponent('/../etc/passwd')}`)).status).toBe(400);
  });

  it('rechaza imágenes inválidas (proporción, vacía, no-imagen) sin tocar nada', async () => {
    for (const f of ['/wrong.jpg', '/flat.jpg', '/junk.jpg']) {
      const r = await send('post', `artwork/${sid}/tmdb/apply`, { kind: 'poster', filePath: f, language: 'en' });
      expect(r.status, f).toBe(422);
    }
    expect((await get(`artwork/${sid}`)).body.poster.origin).toBe('local');
  });

  it('aplicar poster: gana a lo local, guarda procedencia, y el original de media/ queda intacto', async () => {
    const localBefore = createHash('sha256').update(await fs.readFile(path.join(lib.mediaRoot, 'Another', 'poster.jpg'))).digest('hex');
    const r = await send('post', `artwork/${sid}/tmdb/apply`, { kind: 'poster', filePath: '/poster.jpg', language: 'en' });
    expect(r.status).toBe(200);
    await settle();
    const d = (await get(`artwork/${sid}`)).body;
    expect(d.poster.origin).toBe('tmdb');
    expect(d.poster.provenance.provider).toMatchObject({ name: 'tmdb', tmdbId: 1, language: 'en', filePath: '/poster.jpg' });
    expect(d.poster.provenance.sha256).toBe(r.body.sha256);
    expect(d.poster.provenance.approved).toBe(true);
    const served = await request(h.app).get(`/api/series/${sid}/poster`);
    expect(createHash('sha256').update(served.body).digest('hex')).toBe(r.body.sha256);
    expect(createHash('sha256').update(await fs.readFile(path.join(lib.mediaRoot, 'Another', 'poster.jpg'))).digest('hex')).toBe(localBefore);
    expect(h.library.getSeries(sid)!.artworkSource).toBe('tmdb');
  });

  it('sigue funcionando offline: servir y reescanear no hace NINGUNA petición a TMDB', async () => {
    const n = tmdb.hits.length;
    await settle();
    const served = await request(h.app).get(`/api/series/${sid}/poster`);
    expect(served.status).toBe(200);
    expect(h.library.getSeries(sid)!.artworkSource).toBe('tmdb');
    expect(tmdb.hits.length).toBe(n);
  });

  it('un escaneo normal no sustituye la carátula de TMDB', async () => {
    const before = await fs.readFile(h.artwork.store.file(sid, 'poster.jpg'));
    await settle();
    await settle();
    expect((await fs.readFile(h.artwork.store.file(sid, 'poster.jpg'))).equals(before)).toBe(true);
  });

  it('bloqueada = no se reemplaza sin confirmación explícita; con ella, se archiva la anterior', async () => {
    expect((await send('post', `artwork/${sid}/state`, { kind: 'poster', locked: true })).status).toBe(200);
    const denied = await send('post', `artwork/${sid}/tmdb/apply`, { kind: 'poster', filePath: '/poster.jpg', language: 'en' });
    expect(denied.status).toBe(409);
    expect(denied.body.error?.code ?? denied.body.code).toBe('ARTWORK_PROTECTED');
    expect((await send('post', `artwork/${sid}/state`, { kind: 'poster', locked: false })).status).toBe(200);
  });

  it('release: quita lo de TMDB y vuelve a la portada local, sin borrar nada', async () => {
    const r = await send('post', `artwork/${sid}/tmdb/release`, { kind: 'poster' });
    expect(r.status).toBe(200);
    await settle();
    expect(h.library.getSeries(sid)!.artworkSource).toBe('local');
    expect((await h.artwork.store.listHistory(sid)).some((x) => x.kind === 'poster')).toBe(true);
  });

  it('logo y backdrop de TMDB se guardan localmente y se sirven', async () => {
    expect((await send('post', `artwork/${sid}/tmdb/apply`, { kind: 'backdrop', filePath: '/back.jpg', language: null })).status).toBe(200);
    expect((await send('post', `artwork/${sid}/tmdb/apply`, { kind: 'logo', filePath: '/logo.png', language: 'en' })).status).toBe(200);
    await settle();
    const lg = await request(h.app).get(`/api/series/${sid}/logo`);
    expect(lg.headers['content-type'], JSON.stringify(lg.body).slice(0, 300)).toMatch(/png/);
    const bd = await request(h.app).get(`/api/series/${sid}/backdrop`);
    const m = await sharp(bd.body).metadata();
    expect([m.width, m.height]).toEqual([1920, 1080]);
    expect((await get(`artwork/${sid}`)).body.logo.origin).toBe('tmdb');
  });

  it('actualización masiva: previsualiza sin escribir; ambiguas se omiten; protegidas se saltan', async () => {
    await send('post', `artwork/${sid}/state`, { kind: 'backdrop', locked: true });
    const before = await fs.readFile(h.artwork.store.file(sid, 'backdrop.jpg'));
    await send('post', 'artwork/tmdb/bulk/preview', { language: 'en' });
    let st = (await get('artwork/tmdb/bulk')).body;
    for (let i = 0; i < 50 && st.phase === 'previewing'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      st = (await get('artwork/tmdb/bulk')).body;
    }
    expect(st.phase).toBe('ready');
    const amb = st.items.find((i: { id: string }) => i.id === noYearId);
    expect(amb.state).toBe('skipped');
    expect(amb.verdict).toBe('ambiguous');
    const mine = st.items.find((i: { id: string }) => i.id === sid);
    expect(mine.skipped.backdrop).toMatch(/Bloqueada/);
    expect(mine.plan.poster).toBeTruthy();
    expect((await fs.readFile(h.artwork.store.file(sid, 'backdrop.jpg'))).equals(before)).toBe(true);
    await send('post', 'artwork/tmdb/bulk/apply', {});
    for (let i = 0; i < 50 && st.phase !== 'done'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      st = (await get('artwork/tmdb/bulk')).body;
    }
    expect(st.phase).toBe('done');
    expect((await fs.readFile(h.artwork.store.file(sid, 'backdrop.jpg'))).equals(before)).toBe(true); // bloqueada: intacta
    expect((await get(`artwork/${sid}`)).body.poster.origin).toBe('tmdb');
    expect((await get(`artwork/${noYearId}`)).body.poster.origin).not.toBe('tmdb'); // la ambigua no se tocó
  });

  it('el token solo viaja al servidor de TMDB y nunca está en data/ ni en las respuestas', async () => {
    expect(tmdb.hits.every((x) => !x.startsWith('noauth /search') && !x.startsWith('noauth /tv'))).toBe(true);
    const grep = async (dir: string): Promise<boolean> => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (await grep(p)) return true; }
        else if (!/\.(jpg|png)$/.test(e.name) && (await fs.readFile(p, 'utf8').catch(() => '')).includes(TOKEN)) return true;
      }
      return false;
    };
    expect(await grep(h.config.dataDir)).toBe(false);
  });

  it('el cliente respeta el límite de ritmo', async () => {
    const c = new TmdbClient({ token: TOKEN, apiBase: tmdb.base, imageBase: `${tmdb.base}/img`, rate: 20 });
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 6 }, (_, i) => c.search('tv', `x${i}`, undefined, 'en-US')));
    expect(Date.now() - t0).toBeGreaterThanOrEqual(5 * 50 - 20);
  });
});
