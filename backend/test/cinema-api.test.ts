import fsp from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sanitizePrefs } from '../src/profiles/ProfileService.js';
import { hashPassword } from '../src/security/password.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const PW = 'una-contrasena-larga-123';

describe('Cinema Experience · API', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let jar = '';
  let csrf = '';
  let epId = '';
  const adminPost = (url: string, body: object = {}) => request(h.app).post(`/api/admin${url}`).set('Cookie', jar).set('X-CSRF-Token', csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1').send({ confirm: true, ...body });
  beforeAll(async () => {
    ctx = await makeTempLibrary({ 'Serie X/Season 01/S01E01.mp4': 'aa', 'Serie X/Season 01/S01E02.mp4': 'bb' });
    h = await makeApp(ctx.mediaRoot);
    await fsp.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword(PW) }), { mode: 0o600 });
    const ok = await request(h.app).post('/api/admin/auth/login').set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1').send({ password: PW });
    jar = (ok.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    csrf = ok.body.csrfToken as string;
    epId = h.library.getSeries(h.library.listSeries()[0]!.id)!.seasons[0]!.episodes[0]!.id;
  });
  afterAll(async () => { h.app.services.stop(); await ctx.cleanup(); });

  it('migración: las tablas de Smart Skip existen', () => {
    const t = h.app.services.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('media_segments','segment_analysis','cinema_stats')");
    expect(t.map((x) => x.name).sort()).toEqual(['cinema_stats', 'media_segments', 'segment_analysis']);
  });

  it('el reproductor solo recibe intervalos APROBADOS', async () => {
    expect((await request(h.app).get(`/api/episodes/${epId}/segments`)).body).toEqual({ segments: [] });
    const seg = h.app.services.segments.setManual(epId, 'intro', 35, 125);
    h.app.services.db.run("UPDATE media_segments SET status = 'pending' WHERE id = ?", seg.id);
    expect((await request(h.app).get(`/api/episodes/${epId}/segments`)).body.segments).toEqual([]);
    h.app.services.segments.setStatus([seg.id], 'approved');
    expect((await request(h.app).get(`/api/episodes/${epId}/segments`)).body.segments).toEqual([{ kind: 'intro', start: 35, end: 125 }]);
    expect((await request(h.app).get('/api/episodes/zzzz!/segments')).status).toBe(400);
  });

  it('contadores: lista cerrada de eventos', async () => {
    expect((await request(h.app).post('/api/cinema/event').send({ name: 'skip_intro' })).status).toBe(204);
    expect((await request(h.app).post('/api/cinema/event').send({ name: 'auto_next' })).status).toBe(204);
    expect((await request(h.app).post('/api/cinema/event').send({ name: 'drop table' })).status).toBe(400);
    const s = h.app.services.segments.stats();
    expect(s.skipped.intro).toBe(1);
    expect(s.autoNextEpisode).toBe(1);
  });

  it('el panel exige sesión, CSRF y confirmación', async () => {
    expect((await request(h.app).get('/api/admin/smart-skip')).status).toBe(401);
    expect((await request(h.app).post('/api/admin/smart-skip/analyze-all').send({ confirm: true })).status).toBe(401);
    const noConfirm = await request(h.app).post('/api/admin/smart-skip/cancel').set('Cookie', jar).set('X-CSRF-Token', csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1').send({});
    expect(noConfirm.status).toBe(400);
    const ov = await request(h.app).get('/api/admin/smart-skip').set('Cookie', jar);
    expect(ov.status).toBe(200);
    expect(ov.body.stats.approved).toBe(1);
    expect(ov.body.ffmpegAvailable).toBe(false); // este servidor de prueba no tiene FFmpeg
    expect((await adminPost('/smart-skip/series/' + h.library.listSeries()[0]!.id + '/analyze')).status).toBe(503);
  });

  it('el panel edita, desactiva y copia intervalos', async () => {
    const ep2 = h.library.getSeries(h.library.listSeries()[0]!.id)!.seasons[0]!.episodes[1]!.id;
    const put = await request(h.app).put(`/api/admin/smart-skip/episodes/${ep2}`).set('Cookie', jar).set('X-CSRF-Token', csrf).set('Origin', 'http://127.0.0.1').set('Host', '127.0.0.1').send({ confirm: true, kind: 'credits', start: 1, end: 2 });
    expect(put.status).toBe(400); // < 3 s
    const ap = await adminPost('/smart-skip/apply', { source: epId, kind: 'intro', targets: [ep2] });
    expect(ap.body).toMatchObject({ ok: true, applied: 1 });
    const det = await request(h.app).get(`/api/admin/smart-skip/series/${h.library.listSeries()[0]!.id}`).set('Cookie', jar);
    expect(det.body.episodes[1].segments[0]).toMatchObject({ kind: 'intro', start: 35, end: 125, status: 'approved', source: 'manual' });
    const off = await adminPost('/smart-skip/status', { ids: [det.body.episodes[1].segments[0].id], status: 'disabled' });
    expect(off.body.updated).toBe(1);
    expect((await request(h.app).get(`/api/episodes/${ep2}/segments`)).body.segments).toEqual([]);
  });
});

describe('Cinema Experience · preferencias de perfil', () => {
  it('sanea las preferencias nuevas y conserva las existentes', () => {
    expect(sanitizePrefs({ autoplay: false, speed: 1.25, audioLang: 'JPN', autoSkipIntro: true, autoSkipRecap: 'sí', autoSkipCredits: false, nextCountdown: 99 }))
      .toEqual({ autoplay: false, speed: 1.25, audioLang: 'jpn', autoSkipIntro: true, autoSkipCredits: false, nextCountdown: 30 });
    expect(sanitizePrefs({ nextCountdown: 1 }).nextCountdown).toBe(3);
    expect(sanitizePrefs({ nextCountdown: 'x' })).toEqual({});
  });
});
