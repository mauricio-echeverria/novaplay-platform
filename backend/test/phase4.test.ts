import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db } from '../src/persistence/db.js';
import { JobQueue } from '../src/media/JobQueue.js';
import { MetricsCollector } from '../src/monitoring/MetricsCollector.js';
import { aggregateCpu, cpuPercent, parseNetstat, parseProcNetDev, parseVmStat, parseMeminfo } from '../src/monitoring/sources.js';
import { hashPassword, validatePasswordStrength } from '../src/security/password.js';
import { SessionManager, parseHeartbeat, parsePlaybackEvent, type EpisodeInfo } from '../src/sessions/SessionManager.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const CTX = { ip: '10.0.0.5', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' };

describe('métricas: parsers y deltas reales', () => {
  it('CPU por delta; sin delta o con núcleos distintos → null (N/D)', () => {
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 300 })).toBe(50);
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 100, total: 200 })).toBeNull();
    expect(aggregateCpu([], [{ idle: 1, total: 2 }])).toEqual({ total: null, perCore: null });
    const r = aggregateCpu([{ idle: 0, total: 100 }, { idle: 0, total: 100 }], [{ idle: 100, total: 200 }, { idle: 0, total: 200 }]);
    expect(r.total).toBe(50);
    expect(r.perCore).toEqual([0, 100]);
  });
  it('vm_stat: libre + inactiva + especulativa', () => {
    const t = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 100.\nPages active: 999.\nPages inactive: 50.\nPages speculative: 10.\n';
    expect(parseVmStat(t)).toBe(160 * 16384);
    expect(parseVmStat('basura')).toBeNull();
  });
  it('/proc/meminfo', () => {
    const m = parseMeminfo('MemTotal: 1000 kB\nMemAvailable: 400 kB\nSwapTotal: 200 kB\nSwapFree: 150 kB\n');
    expect(m.availableBytes).toBe(400 * 1024);
    expect(m.swapUsedBytes).toBe(50 * 1024);
  });
  it('netstat -ib: solo interfaces pedidas, sin duplicar filas por dirección', () => {
    const t = [
      'Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll',
      'en0 1500 <Link#6> aa:bb:cc:dd:ee:ff 100 0 5000 90 0 3000 0',
      'en0 1500 192.168.1 192.168.1.5 100 - 5000 90 - 3000 -',
      'lo0 16384 <Link#1> 10 0 99 10 0 99 0',
    ].join('\n');
    expect(parseNetstat(t, new Set(['en0']))).toEqual({ inBytes: 5000, outBytes: 3000 });
    expect(parseNetstat(t, new Set(['en9']))).toBeNull();
  });
  it('/proc/net/dev', () => {
    const t = 'Inter-| Receive\n eth0: 1000 1 0 0 0 0 0 0 2000 1 0 0 0 0 0 0\n';
    expect(parseProcNetDev(t, new Set(['eth0']))).toEqual({ inBytes: 1000, outBytes: 2000 });
  });
});

describe('persistencia SQLite y retención', () => {
  it('migra, agrega por minuto/hora y respeta la retención', async () => {
    const db = new Db(':memory:');
    expect(db.schemaVersion).toBeGreaterThan(0);
    let now = Date.UTC(2026, 0, 10, 12, 0, 5);
    const c = new MetricsCollector({
      db, intervalMs: 4000, minuteDays: 7, hourDays: 30, version: 'test',
      deps: {
        now: () => now,
        cpus: () => [{ idle: 0, total: 0 }],
        readNet: async () => null,
        readMem: async () => ({ availableBytes: null, swapTotalBytes: null, swapUsedBytes: null }),
      },
    });
    for (let i = 0; i < 3; i++) { await c.sample(); now += 4000; }
    now += 60_000;
    await c.sample();
    c.flushMinute();
    expect(db.get<{ c: number }>('SELECT COUNT(*) AS c FROM metrics_minute')!.c).toBeGreaterThanOrEqual(1);
    expect(db.get<{ c: number }>('SELECT COUNT(*) AS c FROM metrics_hour')!.c).toBe(1);
    // Una fila antigua (40 días) debe eliminarse; las recientes permanecen.
    const old = Math.floor(now / 1000) - 40 * 86400;
    db.run('INSERT INTO metrics_minute (ts, samples) VALUES (?, 1)', old);
    db.run('INSERT INTO metrics_hour (ts, samples) VALUES (?, 1)', old);
    expect(c.prune(now)).toBe(2);
    expect(c.history('1h').points.length).toBeGreaterThan(0);
    db.close();
  });
});

const EP: EpisodeInfo & { id: string } = {
  id: 'ep00000001', seriesId: 's1', seriesName: 'Serie', season: 1, number: 1, title: 'Uno', posterUrl: null, thumbnailUrl: null,
  durationSeconds: 1400, nominalBitrate: 1_000_000, width: 1280, height: 720, videoCodec: 'h264', audioCodec: 'aac', container: 'mp4',
};

function sessions() {
  let now = 1_000_000;
  const db = new Db(':memory:');
  const m = new SessionManager({ db, lookup: (id) => (id === EP.id ? EP : undefined), now: () => now });
  return { db, m, adv: (ms: number) => { now += ms; }, tick: () => now };
}
const hb = (deviceId: string, sessionId: string, extra: Record<string, unknown> = {}) => parseHeartbeat({ deviceId, sessionId, page: '/', visible: true, ...extra });
const pbBody = (position: number, state = 'playing') => ({ playback: { playbackId: 'pb-12345678', episodeId: EP.id, state, position, duration: 1400 } });

describe('SessionManager', () => {
  it('valida entradas hostiles', () => {
    expect(() => parseHeartbeat({ deviceId: '../x', sessionId: 'abcdefgh' })).toThrow();
    expect(() => parseHeartbeat({ deviceId: 'abcdefgh', sessionId: 'abcdefgh', playback: { playbackId: 'x', episodeId: EP.id, state: 'playing', position: 1 } })).toThrow();
    expect(() => parsePlaybackEvent({ deviceId: 'abcdefgh', sessionId: 'abcdefgh', playbackId: 'pb-12345678', episodeId: EP.id, type: 'hack', position: 1 })).toThrow();
  });
  it('multi-dispositivo y multi-pestaña: un dispositivo, dos sesiones', () => {
    const { m } = sessions();
    m.heartbeat(hb('dev-aaaaaaaa', 'ses-aaaaaaaa'), CTX);
    m.heartbeat(hb('dev-aaaaaaaa', 'ses-bbbbbbbb'), CTX);
    m.heartbeat(hb('dev-cccccccc', 'ses-cccccccc'), { ip: '10.0.0.6', userAgent: 'Mozilla/5.0 (X11; Linux) Chrome/130' });
    const s = m.snapshot().summary;
    expect(s.devices).toBe(2);
    expect(s.sessions).toBe(3);
  });
  it('desconexión por falta de latido y reconexión con el mismo sessionId', () => {
    const { m, adv } = sessions();
    m.heartbeat(hb('dev-aaaaaaaa', 'ses-aaaaaaaa'), CTX);
    adv(40_000);
    expect(m.snapshot().sessions[0]!.state).toBe('idle');
    adv(25_000);
    expect(m.snapshot().sessions[0]!.state).toBe('disconnected');
    expect(m.snapshot().summary.sessions).toBe(0);
    m.heartbeat(hb('dev-aaaaaaaa', 'ses-aaaaaaaa'), CTX);
    expect(m.snapshot().sessions[0]!.state).toBe('browsing');
  });
  it('tiempo visto excluye pausas y saltos; buffering y bytes se contabilizan', () => {
    const { m, adv, db } = sessions();
    const ev = (type: string, position: number) =>
      m.playbackEvent(parsePlaybackEvent({ deviceId: 'dev-aaaaaaaa', sessionId: 'ses-aaaaaaaa', playbackId: 'pb-12345678', episodeId: EP.id, type, position, duration: 1400 }), CTX);
    ev('play', 0);
    adv(10_000); m.heartbeat(hb('dev-aaaaaaaa', 'ses-aaaaaaaa', pbBody(10)), CTX);
    ev('pause', 10);
    adv(20_000); // 20 s en pausa: no cuentan
    ev('resume', 10);
    ev('seek', 600); // salto: no cuenta
    adv(5_000); m.heartbeat(hb('dev-aaaaaaaa', 'ses-aaaaaaaa', pbBody(605)), CTX);
    ev('buffer', 605);
    m.recordBytes('pb-12345678', 1234);
    const st = m.snapshot().streams[0]!;
    expect(st.watchedSeconds).toBeGreaterThanOrEqual(14);
    expect(st.watchedSeconds).toBeLessThanOrEqual(16);
    expect(st.bufferEvents).toBe(1);
    expect(st.bytes).toBe(1234);
    expect(st.directPlay).toBe(true);
    ev('finish', 1399);
    m.flush();
    const row = db.get<{ completed: number }>('SELECT completed FROM playbacks WHERE playback_id = ?', 'pb-12345678');
    expect(row?.completed).toBe(1);
    expect(m.snapshot().streams).toHaveLength(0);
  });
  it('el nombre del dispositivo solo cambia manualmente y persiste', () => {
    const { m, db } = sessions();
    m.heartbeat(hb('dev-aaaaaaaa', 'ses-aaaaaaaa'), CTX);
    expect(m.renameDevice('dev-aaaaaaaa', 'Salón')).toBe(true);
    expect(m.snapshot().sessions[0]!.deviceName).toBe('Salón');
    m.flush();
    expect(db.get<{ custom_name: string }>('SELECT custom_name FROM devices WHERE device_id = ?', 'dev-aaaaaaaa')?.custom_name).toBe('Salón');
  });
});

describe('JobQueue: reintento, cancelación y prioridad de reproducción', () => {
  it('reintenta fallidos de forma controlada y cancela pendientes', async () => {
    let allow = false;
    const q = new JobQueue({ concurrency: 1, gate: (p) => allow || p === 0 });
    let runs = 0;
    q.add('a', 0, async () => { runs++; if (runs === 1) throw new Error('boom'); }, { type: 'thumbnail', seriesId: 's1' });
    q.add('b', 1, async () => {}, { type: 'thumbnail' });
    const pending = q.list().find((j) => j.state === 'pending')!;
    expect(q.cancel(pending.id)).toEqual({ ok: true });
    expect(q.cancel(pending.id).ok).toBe(false);
    allow = true;
        await q.idle();
    const failed = q.list().find((j) => j.state === 'failed');
    expect(failed?.error).toContain('boom');
    expect(q.retry(failed!.id)).toEqual({ ok: true });
    await q.idle();
    expect(runs).toBe(2);
    expect(q.list().find((j) => j.id === failed!.id)?.state).toBe('completed');
    expect(q.retry(failed!.id).ok).toBe(false);
  });
  it('mientras hay reproducción los trabajos pesados esperan; los interactivos no', async () => {
    let playing = true;
    const q = new JobQueue({ concurrency: 2, gate: (p) => !playing || p < 1 });
    const done: string[] = [];
    q.add('heavy', 1, async () => { done.push('heavy'); }, { type: 'artwork' });
    q.add('probe', 0, async () => { done.push('probe'); }, { type: 'probe' });
    await new Promise((r) => setTimeout(r, 50));
    expect(done).toEqual(['probe']);
    playing = false;
    await q.idle();
    expect(done).toEqual(['probe', 'heavy']);
  });
});

describe('Control Center: autenticación, CSRF y rate limit (HTTP)', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let episodeId: string;
  const BYTES = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
  const PW = 'contraseña-larga-segura-1';

  beforeAll(async () => {
    ctx = await makeTempLibrary({ 'Serie X/Temporada 01/S01E01.mp4': BYTES });
    h = await makeApp(ctx.mediaRoot);
    episodeId = h.library.listSeries().flatMap((s) => h.library.getSeries(s.id)!.seasons.flatMap((x) => x.episodes))[0]!.id;
  });
  afterAll(async () => {
    h.app.services.stop();
    await ctx.cleanup();
  });

  it('contraseñas débiles se rechazan', () => {
    expect(validatePasswordStrength('corta')).not.toBeNull();
    expect(validatePasswordStrength(PW)).toBeNull();
  });

  it('sin credencial configurada: 503 y nada de admin accesible', async () => {
    const st = await request(h.app).get('/api/admin/auth/status');
    expect(st.body.configured).toBe(false);
    expect((await request(h.app).post('/api/admin/auth/login').send({ password: 'x'.repeat(14) })).status).toBe(503);
    expect((await request(h.app).get('/api/admin/overview')).status).toBe(401);
  });

  it('login, endpoints protegidos, CSRF, origen, rate limit y logout', async () => {
    await fs.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword(PW) }), { mode: 0o600 });
    for (const p of ['overview', 'system', 'sessions', 'streams', 'library', 'jobs', 'logs', 'analytics', 'health', 'settings', 'metrics/current']) {
      expect((await request(h.app).get(`/api/admin/${p}`)).status, p).toBe(401);
    }
    const bad = await request(h.app).post('/api/admin/auth/login').send({ password: 'incorrecta-123456' });
    expect(bad.status).toBe(401);
    const ok = await request(h.app).post('/api/admin/auth/login').send({ password: PW });
    expect(ok.status).toBe(200);
    const cookie = (ok.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    const csrf = ok.body.csrfToken as string;
    const jar = cookie.split(';')[0]!;
    expect((await request(h.app).get('/api/admin/overview').set('Cookie', jar)).status).toBe(200);
    expect((await request(h.app).get('/api/admin/metrics/history?range=1h').set('Cookie', jar)).status).toBe(200);
    expect((await request(h.app).get('/api/admin/metrics/history?range=9y').set('Cookie', jar)).status).toBe(400);
    // POST sin CSRF → 403; con CSRF pero Origin ajeno → 403; correcto → 200.
    expect((await request(h.app).post('/api/admin/library/refresh').set('Cookie', jar)).status).toBe(403);
    expect((await request(h.app).post('/api/admin/library/refresh').set('Cookie', jar).set('X-CSRF-Token', csrf).set('Origin', 'http://evil.example')).status).toBe(403);
    expect((await request(h.app).post('/api/admin/library/refresh').set('Cookie', jar).set('X-CSRF-Token', csrf)).status).toBeLessThan(300);
    // Acciones destructivas exigen confirmación explícita.
    const sid = h.library.listSeries()[0]!.id;
    expect((await request(h.app).post(`/api/admin/artwork/${sid}/regenerate`).set('Cookie', jar).set('X-CSRF-Token', csrf).send({})).status).toBe(400);
    // X-Forwarded-For no se usa para identificar al cliente.
    const audit = h.app.services.auth.auditLog(5);
    expect(audit.some((a) => a.action === 'login' && a.ok)).toBe(true);
    expect(audit.every((a) => !a.ip.includes('1.2.3.4'))).toBe(true);
    // Logout invalida la sesión.
    expect((await request(h.app).post('/api/admin/auth/logout').set('Cookie', jar).set('X-CSRF-Token', csrf)).status).toBeLessThan(300);
    expect((await request(h.app).get('/api/admin/overview').set('Cookie', jar)).status).toBe(401);
    // Rate limit: 5 fallos → 429 con Retry-After, incluso con la contraseña correcta.
    for (let i = 0; i < 6; i++) await request(h.app).post('/api/admin/auth/login').set('X-Forwarded-For', `1.2.3.${i}`).send({ password: 'incorrecta-123456' });
    const blocked = await request(h.app).post('/api/admin/auth/login').send({ password: PW });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('latidos públicos validados y /api/stream con ?pb= conserva Range y cuenta bytes', async () => {
    const dev = 'dev-testtest1', ses = 'ses-testtest1', pb = 'pb-testtest01';
    expect((await request(h.app).post('/api/session/heartbeat').send({ deviceId: '!!', sessionId: ses })).status).toBe(400);
    expect((await request(h.app).post('/api/session/heartbeat').send({ deviceId: dev, sessionId: ses, page: '/', visible: true })).status).toBeLessThan(300);
    const r = await request(h.app).get(`/api/stream/${episodeId}?pb=${pb}`).set('Range', 'bytes=0-999').buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(206);
    expect(r.headers['content-range']).toBe('bytes 0-999/5000');
    expect(Buffer.compare(r.body as Buffer, BYTES.subarray(0, 1000))).toBe(0);
    expect((await request(h.app).get(`/api/stream/${episodeId}`).set('Range', 'bytes=9999-')).status).toBe(416);
    const s = h.app.services.streams.totals();
    expect(s.status206).toBeGreaterThanOrEqual(1);
    expect(s.bytesSent).toBeGreaterThanOrEqual(1000);
    expect(s.status416).toBe(1);
    // pb inválido no rompe la reproducción: simplemente no se atribuye.
    expect((await request(h.app).get(`/api/stream/${episodeId}?pb=../../x`).set('Range', 'bytes=0-9')).status).toBe(206);
  });
});
