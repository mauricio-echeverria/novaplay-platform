import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { probeFile } from '../src/media/probe.js';
import { thumbnailTimes } from '../src/media/MediaProcessing.js';
import { legacyEpisodeId } from '../src/library/ids.js';
import { ffmpegTools, makeApp, makeTempLibrary, makeTestVideo } from './helpers.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function lib(files: Record<string, string | Buffer>) {
  const l = await makeTempLibrary(files);
  cleanups.push(l.cleanup);
  return l;
}
const ep = (s: string, n: number, ext = 'mp4') => `Serie/${s}/${s.replace(/\D/g, '').padStart(2, '0') ? '' : ''}x`.replace('x', `S${String(parseInt(s.replace(/\D/g, ''), 10)).padStart(2, '0')}E${String(n).padStart(2, '0')}.${ext}`);

describe('estructura de temporadas', () => {
  it('1, 2 y 3+ temporadas con carpetas "Season NN"', async () => {
    for (const count of [1, 2, 3, 4]) {
      const files: Record<string, string> = {};
      for (let s = 1; s <= count; s++) files[ep(`Season ${String(s).padStart(2, '0')}`, 1)] = 'x';
      const l = await lib(files);
      const { library } = await makeApp(l.mediaRoot);
      const series = library.listSeries()[0]!;
      expect(series.seasonCount).toBe(count);
    }
  });

  it('acepta Season 1/01, Temporada 1/01, 01x01 y títulos tras el código', async () => {
    const l = await lib({
      'S/Season 1/01.mp4': 'x',
      'S/Temporada 2/01.mp4': 'x',
      'S/Season 03/03x02.mp4': 'x',
      'S/Season 03/S03E01 - Nombre largo.mp4': 'x',
    });
    const { library } = await makeApp(l.mediaRoot);
    const d = library.getSeries(library.listSeries()[0]!.id)!;
    expect(d.seasons.map((s) => [s.number, s.episodes.map((e) => e.number)])).toEqual([[1, [1]], [2, [1]], [3, [1, 2]]]);
  });

  it('Specials y Temporada 0 son temporada 0 y van primero', async () => {
    const l = await lib({ 'S/Specials/S00E01.mp4': 'x', 'S/Season 01/S01E01.mp4': 'x', 'T/Temporada 0/01.mp4': 'x' });
    const { library } = await makeApp(l.mediaRoot);
    const [s, t] = library.listSeries();
    expect(library.getSeries(s!.id)!.seasons.map((x) => x.number)).toEqual([0, 1]);
    expect(library.getSeries(t!.id)!.seasons.map((x) => x.number)).toEqual([0]);
  });

  it('episodios faltantes no se inventan; orden numérico (10 después de 2)', async () => {
    const l = await lib({ 'S/Season 01/S01E10.mp4': 'x', 'S/Season 01/S01E02.mp4': 'x', 'S/Season 01/S01E01.mp4': 'x' });
    const { library } = await makeApp(l.mediaRoot);
    const eps = library.getSeries(library.listSeries()[0]!.id)!.seasons[0]!.episodes;
    expect(eps.map((e) => e.number)).toEqual([1, 2, 10]);
    expect(eps[1]!.nextEpisodeId).toBe(eps[2]!.id); // el siguiente es el 10, no un hueco
  });

  it('siguiente episodio cruza de temporada', async () => {
    const l = await lib({ 'S/Season 01/S01E01.mp4': 'x', 'S/Season 02/S02E01.mp4': 'x' });
    const { library } = await makeApp(l.mediaRoot);
    const d = library.getSeries(library.listSeries()[0]!.id)!;
    expect(d.seasons[0]!.episodes[0]!.nextEpisodeId).toBe(d.seasons[1]!.episodes[0]!.id);
    expect(d.seasons[1]!.episodes[0]!.previousEpisodeId).toBe(d.seasons[0]!.episodes[0]!.id);
  });

  it('duplicados y carpeta/archivo contradictorios se informan, no se asignan en silencio', async () => {
    const l = await lib({
      'S/Season 01/S01E01.mp4': 'x',
      'S/Season 01/S01E01.mkv': 'y',
      'S/Season 02/S01E05.mp4': 'z',
    });
    const { library } = await makeApp(l.mediaRoot);
    const kinds = library.getIssues().map((i) => i.kind);
    expect(kinds).toContain('duplicate-episode');
    expect(kinds).toContain('season-mismatch');
  });

  it('IDs de episodio no dependen de la ruta (reorganizar no cambia el ID)', async () => {
    const a = await lib({ 'S/Season 01/S01E01.mp4': 'x' });
    const b = await lib({ 'S/Temporada 01/S01E01 - Título.mp4': 'x' });
    const ia = (await makeApp(a.mediaRoot)).library.listSeries()[0]!.id;
    const ib = (await makeApp(b.mediaRoot)).library.listSeries()[0]!.id;
    const ea = (await makeApp(a.mediaRoot)).library;
    const eb = (await makeApp(b.mediaRoot)).library;
    expect(ia).toBe(ib);
    expect(ea.getSeries(ia)!.seasons[0]!.episodes[0]!.id).toBe(eb.getSeries(ib)!.seasons[0]!.episodes[0]!.id);
  });
});

describe('alias de IDs legados (progreso tras reorganizar)', () => {
  it('un manifiesto de reorganización mapea el ID antiguo al nuevo y el stream lo resuelve', async () => {
    const l = await lib({ 'Log/Season 01/S01E01.mp4': Buffer.alloc(100, 1) });
    const reorg = path.join(l.root, 'data', 'reorg');
    await fs.mkdir(reorg, { recursive: true });
    await fs.writeFile(
      path.join(reorg, 'log.json'),
      JSON.stringify({ series: 'Log', moves: [{ from: 'Log 1.mp4', to: 'Season 01/S01E01.mp4' }] }),
    );
    const { app, library } = await makeApp(l.mediaRoot);
    const series = library.listSeries()[0]!;
    const newId = library.getSeries(series.id)!.seasons[0]!.episodes[0]!.id;
    const oldId = legacyEpisodeId(series.id, 'Log 1.mp4');
    expect(oldId).not.toBe(newId);
    const { body } = await request(app).get('/api/library/aliases').expect(200);
    expect(JSON.stringify(body)).toContain(newId);
    await request(app).get(`/api/stream/${oldId}`).expect(200);
  });
});

describe('seguridad de rutas de imágenes y miniaturas', () => {
  it('IDs inválidos o con traversal no devuelven archivos', async () => {
    const l = await lib({ 'S/Season 01/S01E01.mp4': 'x' });
    const { app } = await makeApp(l.mediaRoot);
    for (const bad of ['..', '..%2F..%2Fetc%2Fpasswd', 'zzz', '000000000000']) {
      const r = await request(app).get(`/api/episodes/${bad}/thumbnail`);
      expect([400, 404]).toContain(r.status);
    }
    const r = await request(app).get('/api/series/..%2F/seasons/1/poster');
    expect([400, 404]).toContain(r.status);
  });
  it('los DTO no exponen rutas absolutas', async () => {
    const l = await lib({ 'S/Season 01/S01E01.mp4': 'x' });
    const { app } = await makeApp(l.mediaRoot);
    const id = (await request(app).get('/api/series')).body.series[0].id;
    for (const u of ['/api/series', `/api/series/${id}`, `/api/series/${id}/seasons`, '/api/library/issues', '/api/library']) {
      expect((await request(app).get(u)).text).not.toContain(l.root);
    }
  });
});

describe('catálogo sin FFmpeg (degradación)', () => {
  it('el catálogo responde y no hay miniaturas ni medios', async () => {
    const l = await lib({ 'S/Season 01/S01E01.mp4': 'x' });
    const { app, library } = await makeApp(l.mediaRoot, { tools: null });
    const e = library.getSeries(library.listSeries()[0]!.id)!.seasons[0]!.episodes[0]!;
    expect(e.thumbnailUrl).toBeNull();
    expect(e.media).toBeNull();
    expect(library.getStats().ffmpegAvailable).toBe(false);
    await request(app).get(`/api/episodes/${e.id}/thumbnail`).expect(404);
  });
});

describe('thumbnailTimes', () => {
  it('evita intro/créditos y es determinista, distinto por episodio', () => {
    const t = thumbnailTimes(1440, 3);
    for (const x of t) {
      expect(x).toBeGreaterThanOrEqual(1440 * 0.12);
      expect(x).toBeLessThanOrEqual(1440 * 0.6);
    }
    expect(thumbnailTimes(1440, 3)).toEqual(t);
    expect(thumbnailTimes(1440, 4)).not.toEqual(t);
  });
});

describe.skipIf(!ffmpegTools)('FFmpeg/FFprobe reales', () => {
  async function videoLib(extra: Record<string, string | Buffer> = {}) {
    const l = await lib(extra);
    await makeTestVideo(path.join(l.mediaRoot, 'Real/Season 01/S01E01.mp4'), { seconds: 20, blackSeconds: 3 });
    await makeTestVideo(path.join(l.mediaRoot, 'Real/Season 02/S02E01.mp4'), { seconds: 20, pattern: 'testsrc' });
    return l;
  }
  const snapshot = async (dir: string) => {
    const out: Record<string, string> = {};
    for (const f of await fs.readdir(dir, { recursive: true })) {
      const st = await fs.stat(path.join(dir, f));
      if (st.isFile()) out[f] = `${st.size}:${Math.floor(st.mtimeMs)}`;
    }
    return out;
  };

  it('probe: duración, resolución, códecs y pistas', async () => {
    const l = await videoLib();
    const info = await probeFile(ffmpegTools!, path.join(l.mediaRoot, 'Real/Season 01/S01E01.mp4'));
    expect(info.durationSeconds).toBeGreaterThan(21);
    expect(info.durationSeconds).toBeLessThan(25);
    expect(info).toMatchObject({ width: 640, height: 360, videoCodec: 'h264', audioCodec: 'aac' });
    expect(info.audioTracks.length).toBe(1);
  });

  it('el catálogo está disponible antes de terminar los trabajos; luego hay miniaturas, duración y artwork', async () => {
    const l = await videoLib();
    const { app, library, media, config } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    // Disponible de inmediato (SVG de respaldo, sin miniaturas aún)
    const first = (await request(app).get('/api/series')).body.series[0];
    expect(first.seasonCount).toBe(2);
    expect(first.posterUrl).toBeTruthy();

    await media.idle();
    await library.refresh();
    const d = (await request(app).get(`/api/series/${first.id}`)).body;
    const eps = d.seasons.flatMap((s: { episodes: Array<{ id: string; thumbnailUrl: string | null; media: { durationSeconds: number } | null }> }) => s.episodes);
    expect(eps).toHaveLength(2);
    for (const e of eps) {
      expect(e.media.durationSeconds).toBeGreaterThan(15);
      expect(e.thumbnailUrl).toMatch(/thumbnail/);
      const img = await request(app).get(e.thumbnailUrl).buffer(true).parse((r, cb) => {
        const c: Buffer[] = [];
        r.on('data', (x: Buffer) => c.push(x));
        r.on('end', () => cb(null, Buffer.concat(c)));
      }).expect(200);
      const meta = await sharp(img.body).metadata();
      expect([meta.width, meta.height]).toEqual([640, 360]);
      // no es un fotograma negro (el episodio 1 empieza con 3 s de negro)
      const { channels } = await sharp(img.body).stats();
      expect(channels[0]!.mean).toBeGreaterThan(25);
    }
    // artwork generado desde fotogramas, en data/, nunca en media/
    const gen = await fs.readdir(path.join(config.generatedArtworkDir, first.id));
    expect(gen).toEqual(expect.arrayContaining(['poster.jpg', 'backdrop.jpg']));
    const poster = await sharp(path.join(config.generatedArtworkDir, first.id, 'poster.jpg')).metadata();
    expect(poster.width! / poster.height!).toBeCloseTo(2 / 3, 1);
    const bd = await sharp(path.join(config.generatedArtworkDir, first.id, 'backdrop.jpg')).metadata();
    expect(bd.width! / bd.height!).toBeCloseTo(16 / 9, 1);
    expect((await fs.readdir(path.join(l.mediaRoot, 'Real'))).sort()).toEqual(['Season 01', 'Season 02']); // media intacta
  });

  it('caché: un segundo refresco no regenera ni reescribe nada', async () => {
    const l = await videoLib();
    const { library, media, config } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    await media.idle();
    await library.refresh();
    const before = await snapshot(path.join(config.thumbnailsDir));
    const art = await snapshot(config.generatedArtworkDir);
    await new Promise((r) => setTimeout(r, 30));
    await library.refresh();
    await media.idle();
    expect(await snapshot(config.thumbnailsDir)).toEqual(before);
    expect(await snapshot(config.generatedArtworkDir)).toEqual(art);
  });

  it('regenera la miniatura si falta o si el vídeo cambia', async () => {
    const l = await videoLib();
    const { library, media, config, app } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    await media.idle();
    await library.refresh();
    const id = library.listSeries()[0]!.id;
    const thumb = path.join(config.thumbnailsDir, id, 'season-01', 'S01E01.jpg');
    await fs.rm(thumb);
    await library.refresh();
    await media.idle();
    await library.refresh();
    await expect(fs.stat(thumb)).resolves.toBeTruthy();
    // el vídeo cambia (mismo nombre, otro contenido): la firma cambia y se regenera
    const before = (await fs.stat(thumb)).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    await makeTestVideo(path.join(l.mediaRoot, 'Real/Season 01/S01E01.mp4'), { seconds: 24, pattern: 'testsrc' });
    await library.refresh();
    await media.idle();
    expect((await fs.stat(thumb)).mtimeMs).toBeGreaterThan(before);
    await media.idle();
    void app;
  });

  it('un poster local válido tiene prioridad y no se genera otro poster', async () => {
    const poster = await sharp({ create: { width: 400, height: 600, channels: 3, background: '#336' } }).jpeg().toBuffer();
    const l = await videoLib({ 'Real/poster.jpg': poster });
    const { library, media, config, app } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    await media.idle();
    await library.refresh();
    const s = (await request(app).get('/api/series')).body.series[0];
    expect(s).toMatchObject({ artworkSource: 'local', hasCustomPoster: true });
    const gen = await fs.readdir(path.join(config.generatedArtworkDir, s.id)).catch(() => [] as string[]);
    expect(gen).not.toContain('poster.jpg');
    expect(Buffer.compare(await fs.readFile(path.join(l.mediaRoot, 'Real/poster.jpg')), poster)).toBe(0);
  });

  it('Range sigue funcionando con vídeo real', async () => {
    const l = await videoLib();
    const { app, library } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    const e = library.getSeries(library.listSeries()[0]!.id)!.seasons[0]!.episodes[0]!;
    const r = await request(app).get(`/api/stream/${e.id}`).set('Range', 'bytes=0-99').expect(206);
    expect(r.headers['content-range']).toMatch(/^bytes 0-99\//);
    expect(r.headers['content-type']).toMatch(/video\/mp4/);
  });
});

describe.skipIf(!ffmpegTools)('versión del generador', () => {
  it('assets generados con una versión anterior se CONSERVAN (Fase 6: no se regeneran en masa)', async () => {
    const l = await lib({});
    await makeTestVideo(path.join(l.mediaRoot, 'V/Season 01/S01E01.mp4'), { seconds: 20 });
    const { library, media, config } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    await media.idle();
    const id = library.listSeries()[0]!.id;
    const metaFile = path.join(config.generatedArtworkDir, id, 'meta.json');
    const poster = path.join(config.generatedArtworkDir, id, 'poster.jpg');
    const before = await fs.readFile(poster);
    const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
    await fs.writeFile(metaFile, JSON.stringify({ ...meta, version: 0 }));
    await library.refresh();
    await media.idle();
    expect(Buffer.compare(await fs.readFile(poster), before)).toBe(0);
  });

  it('un poster generado que falta se vuelve a generar', async () => {
    const l = await lib({});
    await makeTestVideo(path.join(l.mediaRoot, 'V/Season 01/S01E01.mp4'), { seconds: 20 });
    const { library, media, config } = await makeApp(l.mediaRoot, { tools: ffmpegTools });
    await media.idle();
    const id = library.listSeries()[0]!.id;
    const poster = path.join(config.generatedArtworkDir, id, 'poster.jpg');
    await fs.rm(poster);
    await library.refresh();
    await media.idle();
    expect((await fs.stat(poster)).size).toBeGreaterThan(1000);
  });
});
