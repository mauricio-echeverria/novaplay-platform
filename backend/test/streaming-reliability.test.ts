import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlaybackEngine } from '../src/playback/PlaybackEngine.js';
import { PlaybackCache } from '../src/playback/PlaybackCache.js';
import { Db } from '../src/persistence/db.js';
import { hashPassword } from '../src/security/password.js';
import { parsePlaybackEvent } from '../src/sessions/SessionManager.js';
import { isClientDisconnect } from '../src/streaming/disconnect.js';
import { StreamIncidents } from '../src/streaming/StreamIncidents.js';
import { StreamStats } from '../src/streaming/StreamStats.js';
import { streamFile, type StreamOutcome } from '../src/streaming/streamFile.js';
import { ffmpegTools, makeApp, makeTempLibrary, makeTestVideo } from './helpers.js';

const PW = 'una-contrasena-larga-123';
const BIG = Buffer.alloc(24 * 1024 * 1024, 5);
const fdCount = () => {
  for (const d of ['/dev/fd', '/proc/self/fd']) {
    try {
      return fs.readdirSync(d).length;
    } catch {
      /* siguiente */
    }
  }
  return -1;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('clasificación de desconexiones', () => {
  it('reconoce cierres normales y no confunde errores reales', () => {
    for (const code of ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ERR_STREAM_PREMATURE_CLOSE', 'ERR_STREAM_UNABLE_TO_PIPE', 'ERR_STREAM_DESTROYED']) {
      expect(isClientDisconnect(Object.assign(new Error('x'), { code }))).toBe(true);
    }
    expect(isClientDisconnect(Object.assign(new Error('x'), { type: 'request.aborted' }))).toBe(true);
    expect(isClientDisconnect(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(true);
    for (const code of ['EIO', 'ENOENT', 'EACCES', 'ENOSPC']) expect(isClientDisconnect(Object.assign(new Error('x'), { code }))).toBe(false);
    expect(isClientDisconnect(new Error('boom'))).toBe(false);
    expect(isClientDisconnect(null)).toBe(false);
  });
});

describe('streamFile: el cliente puede irse en cualquier punto', () => {
  let dir: string;
  let file: string;
  let server: http.Server;
  let port: number;
  let handler: (req: express.Request, res: express.Response) => Promise<void>;
  const outcomes: StreamOutcome[] = [];

  beforeAll(async () => {
    dir = await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'sf-'));
    file = path.join(dir, 'v.mp4');
    await fsp.writeFile(file, BIG);
    const app = express();
    app.get('/v', (req, res) => void handler(req, res));
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fsp.rm(dir, { recursive: true, force: true });
  });
  const target = async () => ({ absPath: file, mimeType: 'video/mp4', realRoot: await fsp.realpath(dir) });

  it('respuesta destruida ANTES de empezar (la carrera que producía ERR_STREAM_UNABLE_TO_PIPE): sin excepción ni descriptor abierto', async () => {
    const before = fdCount();
    handler = async (req, res) => {
      res.destroy(); // el cliente se fue durante los await previos
      const out = await streamFile(req, res, await target());
      outcomes.push(out);
    };
    const s = net.connect(port, '127.0.0.1');
    s.on('error', () => undefined);
    s.write('GET /v HTTP/1.1\r\nHost: x\r\n\r\n');
    await sleep(150);
    s.destroy();
    expect(outcomes.at(-1)).toMatchObject({ kind: 'client-closed', bytes: 0 });
    expect(fdCount()).toBeLessThanOrEqual(before + 2);
  });

  it('cierre a mitad de la transferencia: resultado client-closed, sin error y sin fugas de descriptores', async () => {
    const before = fdCount();
    let done!: () => void;
    const finished = new Promise<void>((r) => (done = r));
    handler = async (req, res) => {
      const out = await streamFile(req, res, await target());
      outcomes.push(out);
      done();
    };
    for (let i = 0; i < 20; i++) {
      const s = net.connect(port, '127.0.0.1');
      s.on('error', () => undefined);
      s.write(`GET /v HTTP/1.1\r\nHost: x\r\nRange: bytes=${i}-\r\n\r\n`);
      let got = 0;
      s.on('data', (d) => {
        got += d.length;
        if (got > 100_000) s.destroy();
      });
      await new Promise((r) => s.once('close', r));
      await finished.catch(() => undefined);
      finished.then(() => undefined);
      await sleep(20);
    }
    const last = outcomes.slice(-20);
    expect(last.every((o) => o.kind === 'client-closed')).toBe(true);
    await sleep(100);
    expect(fdCount()).toBeLessThanOrEqual(before + 2);
  });

  it('transferencia completa: completed con todos los bytes; Range 206 exacto', async () => {
    handler = async (req, res) => {
      outcomes.push(await streamFile(req, res, await target()));
    };
    const r = await fetch(`http://127.0.0.1:${port}/v`, { headers: { Range: 'bytes=100-1099' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe(`bytes 100-1099/${BIG.length}`);
    expect((await r.arrayBuffer()).byteLength).toBe(1000);
    await sleep(30);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'completed', bytes: 1000 });
  });

  it('Range inválido o fuera de rango → 416 con Content-Range', async () => {
    handler = async (req, res) => {
      outcomes.push(await streamFile(req, res, await target()));
    };
    const r = await fetch(`http://127.0.0.1:${port}/v`, { headers: { Range: `bytes=${BIG.length + 10}-` } });
    expect(r.status).toBe(416);
    expect(r.headers.get('content-range')).toBe(`bytes */${BIG.length}`);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'rejected', status: 416 });
  });
});

describe('StreamStats: contadores coherentes', () => {
  it('active vuelve a 0 aunque el cliente se fuera antes de empezar a transmitir; cancelación ≠ error', () => {
    const per: Array<[string, string]> = [];
    const st = new StreamStats(() => undefined, (pb, o) => per.push([pb, o]));
    const fakeRes = { statusCode: 206 } as never;
    const a = st.begin({ method: 'GET' } as never, fakeRes, 'playbackAAAA');
    const b = st.begin({ method: 'GET' } as never, fakeRes, 'playbackBBBB');
    const c = st.begin({ method: 'GET' } as never, fakeRes, 'playbackCCCC');
    expect(st.activeTransfers).toBe(3);
    a.end({ kind: 'client-closed', bytes: 0, phase: 'before-headers' });
    a.end({ kind: 'client-closed', bytes: 0, phase: 'before-headers' }); // idempotente
    b.end({ kind: 'error', error: new Error('EIO'), bytes: 10 });
    c.end({ kind: 'completed', bytes: 5 });
    const t = st.totals();
    expect(t.active).toBe(0);
    expect(t).toMatchObject({ aborted: 1, errors: 1, status206: 3 });
    expect(per).toEqual([['playbackAAAA', 'cancelled'], ['playbackBBBB', 'error']]);
  });
});

describe('StreamIncidents', () => {
  it('agrupa repeticiones idénticas y poda lo antiguo', () => {
    const db = new Db(':memory:');
    let now = 1_000_000_000_000;
    const inc = new StreamIncidents(db, () => now);
    inc.record({ kind: 'player-error', code: 'PLAYER_ERROR', deviceId: 'd1', playbackId: 'p1' });
    now += 1000;
    inc.record({ kind: 'player-error', code: 'PLAYER_ERROR', deviceId: 'd1', playbackId: 'p1' });
    now += 1000;
    inc.record({ kind: 'reconnect', deviceId: 'd1' });
    const list = inc.list();
    expect(list).toHaveLength(2);
    expect(list.find((i) => i.kind === 'player-error')?.detail).toMatchObject({ repeats: 2 });
    expect(inc.countByKind(0)).toEqual({ 'player-error': 1, reconnect: 1 });
    now += 100 * 86_400_000;
    expect(inc.prune(90)).toBe(2);
    db.close();
  });
});

describe('eventos nuevos de reproducción', () => {
  const base = { deviceId: 'device-aaaa1111', sessionId: 'session-aaaa1111', playbackId: 'pbaaaa1111', episodeId: 'epaaaa1111', position: 12 };
  it('acepta startup/reconnect con valor numérico y rechaza tipos desconocidos', () => {
    expect(parsePlaybackEvent({ ...base, type: 'startup', value: 840 })).toMatchObject({ type: 'startup', value: 840 });
    expect(parsePlaybackEvent({ ...base, type: 'reconnect', value: 2, message: 'red' })).toMatchObject({ type: 'reconnect', value: 2 });
    expect(() => parsePlaybackEvent({ ...base, type: 'hack' })).toThrow();
    expect(parsePlaybackEvent({ ...base, type: 'play', value: -5 }).value).toBeUndefined();
  });
});

describe('HTTP: cancelaciones normales no son errores', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let server: http.Server;
  let port: number;
  let jar = '';
  let csrf = '';
  let epId = '';
  beforeAll(async () => {
    ctx = await makeTempLibrary({ 'Serie X/Temporada 01/S01E01.mp4': BIG });
    h = await makeApp(ctx.mediaRoot);
    await fsp.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword(PW) }), { mode: 0o600 });
    const ok = await request(h.app).post('/api/admin/auth/login').send({ password: PW });
    jar = (ok.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    csrf = ok.body.csrfToken as string;
    epId = h.library.listSeries().length ? (h.library.getSeries(h.library.listSeries()[0]!.id)!.seasons[0]!.episodes[0]!.id) : '';
    server = http.createServer(h.app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    h.app.services.stop();
    await ctx.cleanup();
  });

  it('POST de telemetría abortado a mitad del cuerpo (sendBeacon en pagehide): sin log de error ni incidencia', async () => {
    for (let i = 0; i < 6; i++) {
      const s = net.connect(port, '127.0.0.1', () => {
        s.write('POST /api/session/playback-event HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 300\r\n\r\n{"deviceId":"aaaa');
        setTimeout(() => s.destroy(), 15);
      });
      s.on('error', () => undefined);
      await sleep(40);
    }
    await sleep(100);
    expect(h.app.services.logger.recentErrors(60_000)).toBe(0);
    expect(h.app.services.incidents.list()).toHaveLength(0);
  });

  it('JSON inválido → 400 (antes 500)', async () => {
    const r = await request(h.app).post('/api/session/heartbeat').set('Content-Type', 'application/json').send('{no-json');
    expect(r.status).toBe(400);
  });

  it('cancelaciones durante /api/stream: contadas como canceladas, active vuelve a 0, sin errores ni incidencias', async () => {
    for (let i = 0; i < 12; i++) {
      const s = net.connect(port, '127.0.0.1');
      s.on('error', () => undefined);
      s.write(`GET /api/stream/${epId}?pb=playbackAAAA${i} HTTP/1.1\r\nHost: x\r\nRange: bytes=${i * 1000}-\r\n\r\n`);
      let got = 0;
      s.on('data', (d) => {
        got += d.length;
        if (got > 50_000) s.destroy();
      });
      await new Promise((r) => s.once('close', r));
    }
    // cierres inmediatos (RST) antes de recibir nada
    for (let i = 0; i < 20; i++) {
      const s = net.connect(port, '127.0.0.1', () => {
        s.write(`GET /api/stream/${epId} HTTP/1.1\r\nHost: x\r\n\r\n`);
        s.resetAndDestroy();
      });
      s.on('error', () => undefined);
      await sleep(3);
    }
    await sleep(300);
    const t = h.app.services.streams.totals();
    expect(t.active).toBe(0);
    expect(t.errors).toBe(0);
    expect(t.aborted).toBeGreaterThan(0);
    expect(h.app.services.logger.recentErrors(60_000)).toBe(0);
  });

  it('el límite de escrituras de perfiles no afecta a Connect (el televisor envía estado cada 2 s + acks)', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 90; i++) codes.push((await request(h.app).post('/api/connect/device/state').set('X-NovaPlay-Device', 'x'.repeat(40)).send({})).status);
    expect(codes.filter((c) => c === 429)).toHaveLength(0); // 401 (credencial inválida), nunca 429 del limitador de perfiles
    // y el límite propio de perfiles sigue vigente
    const pc: number[] = [];
    for (let i = 0; i < 65; i++) pc.push((await request(h.app).post('/api/profiles/aaaaaaaaaaaaaaaa/select').send({})).status);
    expect(pc.filter((c) => c === 429).length).toBeGreaterThan(0);
  });

  it('el panel Streaming Health exige sesión y devuelve métricas reales con N/D (null) donde no hay dato', async () => {
    expect((await request(h.app).get('/api/admin/streaming/health')).status).toBe(401);
    const r = await request(h.app).get('/api/admin/streaming/health').set('Cookie', jar);
    expect(r.status).toBe(200);
    expect(r.body.transfers.errors).toBe(0);
    expect(r.body.transfers.cancelled).toBeGreaterThan(0);
    expect(r.body.last24h.startupAvgMs).toBeNull(); // nadie ha medido inicios: no se inventa
    expect(Array.isArray(r.body.incidents)).toBe(true);
    void csrf;
  });

  it('startup/reconnect enviados por el reproductor llegan a Streaming Health e incidencias', async () => {
    const body = { deviceId: 'device-aaaa1111', sessionId: 'session-aaaa1111', playbackId: 'pbtestAAAA', episodeId: epId, position: 3, duration: 100 };
    await request(h.app).post('/api/session/heartbeat').send({ deviceId: body.deviceId, sessionId: body.sessionId, page: '/watch', visible: true, playback: { playbackId: body.playbackId, episodeId: epId, state: 'playing', position: 1, duration: 100 } });
    await request(h.app).post('/api/session/playback-event').send({ ...body, type: 'startup', value: 900 }).expect(204);
    await request(h.app).post('/api/session/playback-event').send({ ...body, type: 'reconnect', value: 1, message: 'red' }).expect(204);
    await request(h.app).post('/api/session/playback-event').send({ ...body, type: 'error', message: 'unavailable: 404' }).expect(204);
    h.app.services.sessions.flush();
    const r = await request(h.app).get('/api/admin/streaming/health').set('Cookie', jar);
    const s = r.body.streams.find((x: { playbackId: string }) => x.playbackId === 'pbtestAAAA');
    expect(s).toMatchObject({ startupMs: 900, reconnects: 1 });
    const kinds = (r.body.incidents as Array<{ kind: string }>).map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['reconnect', 'unavailable']));
  });
});

describe('PlaybackEngine: cancelación de trabajos huérfanos', () => {
  it('sweepOrphans cancela solo los trabajos que nadie sondea (respeta consumidores concurrentes)', async () => {
    let now = 1_000_000;
    const dir = await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'eng-'));
    const eng = new PlaybackEngine({ tools: null, cache: new PlaybackCache(dir, 1e9), resolveEpisode: () => undefined, now: () => now });
    // Acceso a internals solo para fabricar trabajos en cola sin FFmpeg
    const internal = eng as unknown as { jobs: Map<string, unknown>; queue: unknown[]; enqueue: (p: unknown) => { lastInterestAt: number; cancelled: boolean } };
    const mk = (key: string) => {
      const job = internal.enqueue({ key, episodeId: key, sig: 's', plan: { mode: 'video-transcode', video: 'h264', audio: 'aac', reason: '' }, src: '/nope', info: {}, encoder: { encoder: 'libx264', hardware: false } });
      return job;
    };
    // Con concurrencia 2 y closed=false se ejecutarían; se marcan en cola manualmente para aislar la lógica.
    (eng as unknown as { closed: boolean }).closed = true;
    const a = mk('aaaa');
    const b = mk('bbbb');
    (eng as unknown as { closed: boolean }).closed = false;
    now += 30_000;
    b.lastInterestAt = now; // otro dispositivo sigue esperando b
    now += 40_000; // a: 70 s sin interés (> 60 s); b: 40 s
    expect(eng.sweepOrphans()).toBe(1);
    expect(a.cancelled).toBe(true);
    expect(internal.jobs.has('aaaa')).toBe(false);
    expect(internal.jobs.has('bbbb')).toBe(true);
    expect(eng.stats().cancelled).toBe(1);
    eng.shutdown();
    await fsp.rm(dir, { recursive: true, force: true });
  });
});

describe.skipIf(!ffmpegTools)('PlaybackEngine: cancelación REAL de FFmpeg sin consumidores', () => {
  it('un trabajo en ejecución que nadie sondea se mata, se limpia el .part y no queda marcado como fallido', async () => {
    const dir = await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'eng2-'));
    const video = path.join(dir, 'src', 'long.mp4');
    // 4K: la codificación dura varios segundos incluso con todos los núcleos, así el trabajo sigue en ejecución cuando se barre
    await makeTestVideo(video, { seconds: 40, size: '3840x2160' });
    let now = 5_000_000;
    const eng = new PlaybackEngine({
      tools: ffmpegTools, cache: new PlaybackCache(path.join(dir, 'cache'), 1e10), encoderPref: 'libx264', now: () => now,
      resolveEpisode: (id) => (id === 'ep1' ? { absPath: video, ext: '.mp4' } : undefined),
    });
    await eng.init();
    const caps = { video: [], audio: [], containers: [] }; // fuerza transcodificación de vídeo
    let r = await eng.resolve('ep1', caps);
    expect(r.status).toBe('preparing');
    for (let i = 0; i < 50 && eng.stats().running === 0; i++) await sleep(100);
    expect(eng.stats().running).toBe(1);
    // Otro dispositivo sigue sondeando: no se cancela
    now += 100_000;
    r = await eng.resolve('ep1', caps);
    now += 100_000; // 100 s desde el último sondeo (< 120 s)
    expect(eng.sweepOrphans()).toBe(0);
    now += 30_000; // 130 s sin nadie
    expect(eng.sweepOrphans()).toBe(1);
    await eng.idle();
    expect(eng.stats()).toMatchObject({ running: 0, cancelled: 1 });
    const parts = (await fsp.readdir(path.join(dir, 'cache'), { recursive: true })).filter((f) => String(f).endsWith('.part'));
    expect(parts).toHaveLength(0);
    // no queda como "failed": una nueva petición vuelve a preparar (no devuelve el error)
    r = await eng.resolve('ep1', caps);
    expect(r.status).toBe('preparing');
    eng.shutdown();
    await eng.idle().catch(() => undefined);
    await fsp.rm(dir, { recursive: true, force: true });
  }, 60_000);
});
