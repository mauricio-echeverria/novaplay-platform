import path from 'node:path';
import fs from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JPEG, PNG, makeApp, makeTempLibrary } from './helpers.js';

const VIDEO = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
let app: Awaited<ReturnType<typeof makeApp>>['app'];
let library: Awaited<ReturnType<typeof makeApp>>['library'];
let episodeId: string;
let mkvId: string;
let seriesId: string;

beforeAll(async () => {
  ctx = await makeTempLibrary({
    'Mi Serie/Temporada 01/S01E01.mp4': VIDEO,
    'Mi Serie/Temporada 01/S01E02 - Ñandú.mp4': VIDEO,
    'Mi Serie/Temporada 02/S02E01.mkv': VIDEO,
    'Mi Serie/poster.jpg': JPEG,
  });
  // Archivo secreto fuera de MEDIA_ROOT, usado para probar enlaces simbólicos hacia afuera.
  await fs.writeFile(path.join(ctx.root, 'secreto.mp4'), 'SECRETO');
  ({ app, library } = await makeApp(ctx.mediaRoot));
  seriesId = library.listSeries()[0]!.id;
  const eps = library.getSeries(seriesId)!.seasons.flatMap((s) => s.episodes);
  episodeId = eps[0]!.id;
  mkvId = eps[2]!.id;
});
afterAll(() => ctx.cleanup());

describe('API REST', () => {
  it('GET /api/health', async () => {
    const r = await request(app).get('/api/health').expect(200);
    expect(r.body.status).toBe('ok');
    expect(r.body.app).toBe('novaplay'); // la APK de TV valida el servidor con este campo
  });

  it('GET /api/series devuelve el catálogo real y estadísticas', async () => {
    const r = await request(app).get('/api/series').expect(200);
    expect(r.body.series).toHaveLength(1);
    expect(r.body.series[0]).toMatchObject({ name: 'Mi Serie', seasonCount: 2, episodeCount: 3 });
    expect(r.body.series[0].posterUrl).toMatch(/^\/api\/series\/[a-f0-9]{12}\/poster/);
    expect(r.body.series[0].backdropUrl).toBeNull();
    expect(r.body.stats).toMatchObject({ seriesCount: 1, episodeCount: 3, mediaRootHint: 'serie' });
  });

  it('no filtra rutas absolutas del sistema de archivos en ninguna respuesta', async () => {
    const bodies = await Promise.all([
      request(app).get('/api/series'),
      request(app).get(`/api/series/${seriesId}`),
      request(app).get(`/api/episodes/${episodeId}`),
      request(app).get('/api/library'),
    ]);
    for (const b of bodies) {
      expect(JSON.stringify(b.body)).not.toContain(ctx.root);
      expect(JSON.stringify(b.body)).not.toContain('/tmp');
    }
  });

  it('detalle, temporadas y episodios', async () => {
    const d = await request(app).get(`/api/series/${seriesId}`).expect(200);
    expect(d.body.seasons.map((s: { number: number }) => s.number)).toEqual([1, 2]);
    const s = await request(app).get(`/api/series/${seriesId}/seasons`).expect(200);
    expect(s.body.seasons[0]).toMatchObject({ number: 1, name: 'Temporada 1', episodeCount: 2 });
    const e = await request(app).get(`/api/series/${seriesId}/seasons/1/episodes`).expect(200);
    expect(e.body.episodes.map((x: { number: number }) => x.number)).toEqual([1, 2]);
    expect(e.body.episodes[1].title).toBe('Ñandú');
    await request(app).get(`/api/series/${seriesId}/seasons/9/episodes`).expect(404);
    await request(app).get(`/api/series/${seriesId}/seasons/abc/episodes`).expect(400);
  });

  it('GET /api/episodes/:id marca la compatibilidad del formato', async () => {
    expect((await request(app).get(`/api/episodes/${episodeId}`).expect(200)).body.playable).toBe(true);
    expect((await request(app).get(`/api/episodes/${mkvId}`).expect(200)).body.playable).toBe(false);
  });

  it('IDs inválidos o inexistentes', async () => {
    await request(app).get('/api/series/zzz').expect(400);
    await request(app).get('/api/series/000000000000').expect(404);
    await request(app).get('/api/episodes/000000000000').expect(404);
    await request(app).get('/api/no-existe').expect(404);
  });

  it('sirve la carátula local', async () => {
    const r = await request(app).get(`/api/series/${seriesId}/poster`).expect(200);
    expect(r.headers['content-type']).toMatch(/image\/jpeg/);
    await request(app).get(`/api/series/${seriesId}/backdrop`).expect(404);
  });

  it('POST /api/library/refresh recoge archivos nuevos', async () => {
    await fs.writeFile(path.join(ctx.mediaRoot, 'Mi Serie/Temporada 02/S02E02.mp4'), VIDEO);
    const r = await request(app).post('/api/library/refresh').expect(200);
    expect(r.body.changes.episodesAdded).toBe(1);
    expect(r.body.stats.episodeCount).toBe(4);
  });
});

describe('GET /api/stream/:episodeId (HTTP Range)', () => {
  const get = (range?: string) => {
    const r = request(app).get(`/api/stream/${episodeId}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    return range ? r.set('Range', range) : r;
  };

  it('200 completo con Accept-Ranges, Content-Length y Content-Type', async () => {
    const r = await get().expect(200);
    expect(r.headers['accept-ranges']).toBe('bytes');
    expect(r.headers['content-length']).toBe('1000');
    expect(r.headers['content-type']).toBe('video/mp4');
    expect(Buffer.compare(r.body, VIDEO)).toBe(0);
  });

  it('206 con rango a-b', async () => {
    const r = await get('bytes=10-19').expect(206);
    expect(r.headers['content-range']).toBe('bytes 10-19/1000');
    expect(r.headers['content-length']).toBe('10');
    expect(Buffer.compare(r.body, VIDEO.subarray(10, 20))).toBe(0);
  });

  it('206 con rango abierto (adelantar) y sufijo (leer el final del MP4)', async () => {
    const open = await get('bytes=990-').expect(206);
    expect(open.headers['content-range']).toBe('bytes 990-999/1000');
    const suffix = await get('bytes=-5').expect(206);
    expect(suffix.headers['content-range']).toBe('bytes 995-999/1000');
    expect(Buffer.compare(suffix.body, VIDEO.subarray(995))).toBe(0);
  });

  it('retroceder: dos peticiones independientes devuelven los bytes correctos', async () => {
    const late = await get('bytes=800-809').expect(206);
    const early = await get('bytes=100-109').expect(206);
    expect(Buffer.compare(late.body, VIDEO.subarray(800, 810))).toBe(0);
    expect(Buffer.compare(early.body, VIDEO.subarray(100, 110))).toBe(0);
  });

  it('416 con Content-Range */size para rangos fuera de límites o inválidos', async () => {
    for (const h of ['bytes=1000-', 'bytes=5000-6000', 'bytes=-0', 'bytes=9-3', 'bytes=abc']) {
      const r = await request(app).get(`/api/stream/${episodeId}`).set('Range', h).expect(416);
      expect(r.headers['content-range']).toBe('bytes */1000');
    }
  });

  it('HEAD devuelve cabeceras sin cuerpo', async () => {
    const r = await request(app).head(`/api/stream/${episodeId}`).expect(200);
    expect(r.headers['content-length']).toBe('1000');
    expect(r.text ?? '').toBe('');
  });

  it('If-Range obsoleto => 200 completo', async () => {
    const r = await request(app).get(`/api/stream/${episodeId}`).set('Range', 'bytes=0-9').set('If-Range', 'W/"otro"').buffer(true).expect(200);
    expect(r.headers['content-length']).toBe('1000');
  });

  it('404 si el archivo fue eliminado tras el escaneo', async () => {
    const tmp = path.join(ctx.mediaRoot, 'Mi Serie/Temporada 02/S02E02.mp4');
    const id = library.getSeries(seriesId)!.seasons[1]!.episodes[1]!.id;
    await fs.rm(tmp);
    await request(app).get(`/api/stream/${id}`).expect(404);
  });
});

describe('seguridad', () => {
  it('path traversal en el ID no llega al sistema de archivos', async () => {
    for (const bad of ['..%2F..%2Fetc%2Fpasswd', '../../etc/passwd', '%2e%2e%2f', 'abc']) {
      const r = await request(app).get(`/api/stream/${bad}`);
      expect([400, 404]).toContain(r.status);
    }
  });

  it('un enlace simbólico colocado después del escaneo que apunta fuera de MEDIA_ROOT se rechaza', async () => {
    const link = path.join(ctx.mediaRoot, 'Mi Serie/Temporada 01/S01E01.mp4');
    const id = episodeId;
    await fs.rm(link);
    await fs.symlink(path.join(ctx.root, 'secreto.mp4'), link);
    const r = await request(app).get(`/api/stream/${id}`);
    expect(r.status).toBe(403);
    expect(r.text).not.toContain('SECRETO');
  });
});
