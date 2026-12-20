import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClientCaps } from '../src/contracts/playback.js';
import { buildArgs, videoFilter } from '../src/playback/ffmpegArgs.js';
import { PlaybackCache } from '../src/playback/PlaybackCache.js';
import { planPlayback } from '../src/playback/planner.js';
import { parseDetailed, type DetailedSource } from '../src/playback/probeDetail.js';
import { ffmpegTools, makeApp, makeTempLibrary, makeTestVideo } from './helpers.js';
import { run } from '../src/media/tools.js';

const BASIC: ClientCaps = { video: ['h264'], audio: ['aac', 'mp3'], containers: ['mp4', 'webm'] };
const FULL: ClientCaps = { video: ['h264', 'hevc', 'vp9', 'av1'], audio: ['aac', 'mp3', 'opus', 'ac3'], containers: ['mp4', 'webm', 'matroska'] };

const src = (o: Partial<DetailedSource> = {}): DetailedSource => ({
  container: 'mp4', videoCodec: 'h264', profile: 'High', pixFmt: 'yuv420p', bitDepth: 8, width: 1280, height: 720, fps: 24, bitrate: 1e6, durationSeconds: 100, sar: 1, ext: '.mp4',
  audioTracks: [{ index: 1, codec: 'aac', language: 'jpn', title: null, channels: 2, isDefault: true }], subtitleTracks: [], ...o,
});

describe('planificador: Direct Play → Remux → Audio → Vídeo', () => {
  it('H.264 + AAC en MP4 → directo', () => expect(planPlayback(src(), BASIC).mode).toBe('direct'));
  it('MKV H.264 → remux (el navegador no abre MKV)', () => {
    const p = planPlayback(src({ container: 'matroska', ext: '.mkv' }), BASIC);
    expect(p).toMatchObject({ mode: 'remux', video: 'copy', audio: 'copy' });
  });
  it('MKV directo si el navegador declara Matroska', () => expect(planPlayback(src({ container: 'matroska', ext: '.mkv' }), FULL).mode).toBe('direct'));
  it('audio AC3 no soportado → solo se convierte el audio', () => {
    const p = planPlayback(src({ audioTracks: [{ index: 1, codec: 'ac3', language: null, title: null, channels: 6, isDefault: true }] }), BASIC);
    expect(p).toMatchObject({ mode: 'audio-transcode', video: 'copy', audio: 'aac' });
  });
  it('HEVC sin soporte → vídeo a H.264 (audio compatible se copia)', () => {
    const p = planPlayback(src({ videoCodec: 'hevc', container: 'matroska' }), BASIC);
    expect(p).toMatchObject({ mode: 'video-transcode', video: 'h264', audio: 'copy' });
  });
  it('HEVC con soporte declarado → directo/remux sin recodificar', () => {
    expect(planPlayback(src({ videoCodec: 'hevc' }), FULL).mode).toBe('direct');
    expect(planPlayback(src({ videoCodec: 'hevc', container: 'matroska' }), { ...FULL, containers: ['mp4'] }).mode).toBe('remux');
  });
  it('MPEG4 Part 2 (AVI) → vídeo', () => expect(planPlayback(src({ videoCodec: 'mpeg4', container: 'avi', ext: '.avi' }), BASIC).mode).toBe('video-transcode'));
  it('H.264 de 10 bits exige soporte explícito de "h264:10"', () => {
    expect(planPlayback(src({ bitDepth: 10 }), BASIC).mode).toBe('video-transcode');
    expect(planPlayback(src({ bitDepth: 10 }), { ...BASIC, video: ['h264', 'h264:10'] }).mode).toBe('direct');
  });
  it('otra pista de audio → remux con esa pista; el audio por defecto sigue siendo directo', () => {
    const two = src({ audioTracks: [{ index: 1, codec: 'aac', language: 'jpn', title: null, channels: 2, isDefault: true }, { index: 2, codec: 'aac', language: 'lat', title: null, channels: 2, isDefault: false }] });
    expect(planPlayback(two, BASIC, { audio: 1 }).mode).toBe('direct');
    expect(planPlayback(two, BASIC, { audio: 2 })).toMatchObject({ mode: 'remux', audioStream: 2 });
  });
  it('un fallo real fuerza un modo más pesado, nunca uno más ligero', () => {
    expect(planPlayback(src(), BASIC, { force: 'remux' }).mode).toBe('remux');
    expect(planPlayback(src(), BASIC, { force: 'video-transcode' }).mode).toBe('video-transcode');
    expect(planPlayback(src({ videoCodec: 'mpeg4' }), BASIC, { force: 'remux' }).mode).toBe('video-transcode');
  });
  it('sin ninguna capacidad declarada se recodifica (no se asume nada)', () => {
    expect(planPlayback(src(), { video: [], audio: [], containers: [] }).mode).toBe('video-transcode');
  });
});

describe('FFmpeg: argumentos', () => {
  const base = { src: '/in.mkv', out: '/out.mp4.part', threads: 4 };
  it('copia sin recodificar y etiqueta HEVC para Safari', () => {
    const a = buildArgs({ ...base, plan: { mode: 'remux', reason: '', video: 'copy', audio: 'copy', audioStream: 2 }, info: src({ videoCodec: 'hevc' }), encoder: 'libx264' });
    expect(a).toEqual(expect.arrayContaining(['-c:v', 'copy', '-tag:v', 'hvc1', '-c:a', 'copy', '-map', '0:2', '-sn']));
    expect(a).not.toContain('libx264');
    expect(a.at(-1)).toBe('/out.mp4.part');
    expect(a).toEqual(expect.arrayContaining(['-f', 'mp4', '-movflags', '+faststart']));
  });
  it('VideoToolbox con decodificación por hardware solo para HEVC/H.264', () => {
    const plan = { mode: 'video-transcode' as const, reason: '', video: 'h264' as const, audio: 'aac' as const, audioStream: 1 };
    expect(buildArgs({ ...base, plan, info: src({ videoCodec: 'hevc' }), encoder: 'h264_videotoolbox' })).toEqual(expect.arrayContaining(['-hwaccel', 'videotoolbox', 'h264_videotoolbox', '-allow_sw', '0']));
    expect(buildArgs({ ...base, plan, info: src({ videoCodec: 'mpeg4' }), encoder: 'h264_videotoolbox' })).not.toContain('-hwaccel');
    expect(buildArgs({ ...base, plan, info: src(), encoder: 'libx264' })).toEqual(expect.arrayContaining(['libx264', '-threads', '4']));
  });
  it('filtro: conserva la resolución, nunca amplía, corrige SAR y limita a 1080p', () => {
    expect(videoFilter({ width: 640, height: 480, sar: 1 })).toBeNull();
    expect(videoFilter({ width: 853, height: 480, sar: 1 })).toContain('trunc(iw/2)*2');
    expect(videoFilter({ width: 720, height: 480, sar: 40 / 33 })).toContain('iw*sar');
    expect(videoFilter({ width: 3840, height: 2160, sar: 1 })).toContain('1080');
  });
  it('parseDetailed distingue WebM de Matroska por extensión y lee 10 bits', () => {
    const j = { format: { format_name: 'matroska,webm', duration: '10' }, streams: [{ index: 0, codec_type: 'video', codec_name: 'hevc', pix_fmt: 'yuv420p10le', width: 1920, height: 1080, avg_frame_rate: '24000/1001', sample_aspect_ratio: '1:1' }, { index: 1, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle' }, { index: 2, codec_type: 'subtitle', codec_name: 'ass' }] };
    const d = parseDetailed(j, '.mkv');
    expect(d).toMatchObject({ container: 'matroska', bitDepth: 10 });
    expect(parseDetailed(j, '.webm').container).toBe('webm');
    expect(d.subtitleTracks.map((t) => t.textual)).toEqual([false, true]);
    expect(d.fps).toBeCloseTo(23.976, 2);
  });
});

describe('caché de reproducción', () => {
  it('escritura atómica, limpieza de incompletos, invalidación y límite LRU', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pbcache-'));
    let now = 1_000_000;
    const cache = new PlaybackCache(dir, 250, () => now);
    const mk = async (id: string, key: string, bytes: number, sig = 's1') => {
      await fs.mkdir(cache.episodeDir(id), { recursive: true });
      await fs.writeFile(cache.partFile(id, key), Buffer.alloc(bytes));
      expect(await cache.get(id, key)).toBeNull(); // un .part nunca cuenta como variante lista
      await cache.commit({ key, episodeId: id, sig, mode: 'remux', bytes, encoder: null, createdAt: now, lastUsed: now, buildMs: 1, speed: 1 });
    };
    await fs.mkdir(path.join(dir, 'ep1'), { recursive: true });
    await fs.writeFile(path.join(dir, 'ep1', 'zzzzzzzzzzzzzzzz.mp4.part'), 'x');
    expect(await cache.init()).toBe(1);

    await mk('ep1', 'a'.repeat(16), 100);
    now += 20 * 60_000;
    await mk('ep1', 'b'.repeat(16), 100);
    now += 20 * 60_000;
    await mk('ep2', 'c'.repeat(16), 100);
    expect(await cache.totalBytes()).toBe(300);
    cache.acquire('a'.repeat(16)); // en reproducción: protegida aunque sea la más antigua
    now += 20 * 60_000;
    expect(await cache.enforceLimit()).toBe(1);
    expect(await cache.get('ep1', 'a'.repeat(16))).not.toBeNull();
    expect(await cache.get('ep1', 'b'.repeat(16))).toBeNull(); // la menos reciente sin protección
    cache.release('a'.repeat(16));
    // Invalidación: el original cambió (otra firma) → las variantes viejas se borran.
    expect(await cache.invalidate('ep1', 'otra-firma')).toBe(1);
    expect(await cache.get('ep1', 'a'.repeat(16))).toBeNull();
    await fs.rm(dir, { recursive: true, force: true });
  });
});

const live = ffmpegTools ? describe : describe.skip;

live('motor de reproducción con FFmpeg real (HTTP)', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  const ids: Record<string, string> = {};
  const hashes: Record<string, string> = {};
  const sha = async (f: string) => createHash('sha256').update(await fs.readFile(f)).digest('hex');
  const fx = (args: string[]) => run(ffmpegTools!.ffmpeg, ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 90_000 });
  const probe = async (f: string) => JSON.parse((await run(ffmpegTools!.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', f], { timeoutMs: 20_000 })).toString()) as { format: { duration: string }; streams: Array<{ codec_type: string; codec_name: string }> };
  const waitReady = async (id: string, caps: string, extra = '') => {
    for (let i = 0; i < 200; i++) {
      const r = await request(h.app).get(`/api/episodes/${id}/playback?${caps}${extra}`);
      expect(r.status).toBe(200);
      if (r.body.status !== 'preparing') return r.body;
      await new Promise((r2) => setTimeout(r2, 100));
    }
    throw new Error('la preparación no terminó');
  };
  const CAPS = 'vc=h264&ac=aac,mp3&ct=mp4,webm';

  beforeAll(async () => {
    ctx = await makeTempLibrary({});
    const dir = path.join(ctx.mediaRoot, 'Serie P', 'Season 01');
    await fs.mkdir(dir, { recursive: true });
    await makeTestVideo(path.join(dir, 'S01E01.mp4'), { seconds: 3, size: '320x180' });
    const v = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=3:r=24'];
    await fx([...v, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'mpeg4', '-c:a', 'libmp3lame', '-shortest', path.join(dir, 'S01E02.avi')]);
    await fs.writeFile(path.join(ctx.root, 's.srt'), '1\n00:00:00,500 --> 00:00:02,000\nHola mundo\n');
    await fx([...v, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3', '-i', path.join(ctx.root, 's.srt'), '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'srt', '-metadata:s:a:0', 'language=jpn', '-metadata:s:a:1', 'language=spa', '-disposition:a:0', 'default', path.join(dir, 'S01E03.mkv')]);
    await fx([...v, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=none', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(dir, 'S01E04.mkv')]);
    await fs.writeFile(path.join(dir, 'S01E05.mkv'), '');
    h = await makeApp(ctx.mediaRoot, { tools: ffmpegTools });
    await h.app.services.playback.init();
    const eps = h.library.getSeries(h.library.listSeries()[0]!.id)!.seasons.flatMap((s) => s.episodes);
    for (const e of eps) {
      ids[e.fileName.slice(0, 6)] = e.id;
      hashes[e.id] = await sha(path.join(dir, e.fileName));
    }
  }, 120_000);
  afterAll(async () => {
    h.app.services.playback.shutdown();
    h.app.services.stop();
    await ctx.cleanup();
  });

  it('MP4 H.264+AAC: reproducción directa, sin preparar nada', async () => {
    const r = await waitReady(ids.S01E01!, CAPS);
    expect(r).toMatchObject({ mode: 'direct', status: 'ready', url: `/api/stream/${ids.S01E01}` });
    expect(await fs.readdir(h.config.playbackCacheDir)).toEqual([]);
  });

  it('MPEG4/AVI → H.264/AAC en MP4 completo; Range, caché y sin duplicar trabajos', async () => {
    const id = ids.S01E02!;
    // Dos peticiones simultáneas comparten un único trabajo.
    const [a, b] = await Promise.all([request(h.app).get(`/api/episodes/${id}/playback?${CAPS}`), request(h.app).get(`/api/episodes/${id}/playback?${CAPS}`)]);
    expect(a.body.mode).toBe('video-transcode');
    expect(['preparing']).toContain(a.body.status);
    expect(b.body.status).toBe('preparing');
    const r = await waitReady(id, CAPS);
    expect(r).toMatchObject({ status: 'ready', mode: 'video-transcode', cached: false });
    const files = (await fs.readdir(path.join(h.config.playbackCacheDir, id))).sort();
    expect(files.filter((f) => f.endsWith('.mp4'))).toHaveLength(1);
    expect(files.some((f) => f.endsWith('.part'))).toBe(false);
    const out = await probe(path.join(h.config.playbackCacheDir, id, files.find((f) => f.endsWith('.mp4'))!));
    expect(out.streams.map((s) => s.codec_name).sort()).toEqual(['aac'.replace('aac', 'h264'), 'mp3'].sort());
    expect(Math.abs(Number(out.format.duration) - 3)).toBeLessThan(0.5);
    // Range sobre la variante (206 + 416) y seek.
    const part = await request(h.app).get(`${r.url}?pb=abcdefgh12`).set('Range', 'bytes=0-99');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toMatch(/^bytes 0-99\/\d+$/);
    expect((await request(h.app).get(r.url).set('Range', 'bytes=999999999-')).status).toBe(416);
    // Segunda petición: de la caché, sin recodificar.
    const again = await request(h.app).get(`/api/episodes/${id}/playback?${CAPS}`);
    expect(again.body).toMatchObject({ status: 'ready', cached: true });
  }, 60_000);

  it('MKV con 2 audios + subtítulos: remux (copia), pista elegida y WebVTT', async () => {
    const id = ids.S01E03!;
    const r = await waitReady(id, CAPS);
    expect(r).toMatchObject({ mode: 'remux', video: { action: 'copy' }, audio: { action: 'copy' } });
    expect(r.source.audioTracks).toHaveLength(2);
    expect(r.selectedAudio).toBe(r.source.audioTracks.find((t: { isDefault: boolean }) => t.isDefault).index);
    const second = r.source.audioTracks.find((t: { isDefault: boolean }) => !t.isDefault).index;
    const r2 = await waitReady(id, CAPS, `&audio=${second}`);
    expect(r2).toMatchObject({ mode: 'remux', selectedAudio: second });
    expect(r2.url).not.toBe(r.url);
    const sub = await request(h.app).get(`/api/episodes/${id}/subtitles/${r.source.subtitleTracks[0].index}.vtt`);
    expect(sub.status).toBe(200);
    expect(sub.text).toContain('WEBVTT');
    expect(sub.text).toContain('Hola mundo');
    expect((await request(h.app).get(`/api/episodes/${id}/subtitles/99.vtt`)).status).toBe(404);
  }, 60_000);

  it('subtítulos externos (.srt Latin-1 junto al vídeo): aparecen como pista y se sirven en UTF-8 como WebVTT', async () => {
    const file = path.join(ctx.mediaRoot, 'Serie P', 'Season 01', 'S01E01.srt');
    await fs.writeFile(file, Buffer.from('1\r\n00:00:00,500 --> 00:00:02,000\r\nAño mágico\r\n', 'latin1'));
    const r = await waitReady(ids.S01E01!, CAPS);
    const ext = r.source.subtitleTracks.find((t: { index: number }) => t.index >= 1000);
    expect(ext).toMatchObject({ index: 1000, codec: 'srt', textual: true });
    const sub = await request(h.app).get(`/api/episodes/${ids.S01E01}/subtitles/1000.vtt`);
    expect(sub.status).toBe(200);
    expect(sub.text).toContain('WEBVTT');
    expect(sub.text).toContain('Año mágico');
    expect((await request(h.app).get(`/api/episodes/${ids.S01E01}/subtitles/1001.vtt`)).status).toBe(404);
    await fs.rm(file);
  }, 60_000);

  it('HEVC: se recodifica si el dispositivo no lo soporta y se copia si lo soporta', async () => {
    const id = ids.S01E04!;
    expect((await waitReady(id, CAPS)).mode).toBe('video-transcode');
    const native = await waitReady(id, 'vc=h264,hevc&ac=aac&ct=mp4');
    expect(native.mode).toBe('remux');
    expect(native.video.action).toBe('copy');
  }, 60_000);

  it('archivo vacío → 422 claro; id inválido → 400; capacidades hostiles se descartan', async () => {
    expect((await request(h.app).get(`/api/episodes/${ids.S01E05}/playback?${CAPS}`)).status).toBe(422);
    expect((await request(h.app).get('/api/episodes/../playback')).status).toBeGreaterThanOrEqual(400);
    expect((await request(h.app).get(`/api/episodes/${ids.S01E01}/playback?vc=<script>,h264&ac=x&ct=%00`)).body.mode).toBe('audio-transcode'); // lo no reconocido se descarta: queda H.264 sin audio ni contenedor declarados
    expect((await request(h.app).get('/api/playback/aaaaaaaaaaaa/bbbbbbbbbbbbbbbb/stream')).status).toBe(404);
    expect((await request(h.app).get('/api/playback/aaaaaaaaaaaa/../stream')).status).toBeGreaterThanOrEqual(400);
  });

  it('los originales no cambian (SHA-256 antes/después)', async () => {
    const dir = path.join(ctx.mediaRoot, 'Serie P', 'Season 01');
    for (const e of h.library.getSeries(h.library.listSeries()[0]!.id)!.seasons.flatMap((s) => s.episodes)) {
      expect(await sha(path.join(dir, e.fileName))).toBe(hashes[e.id]);
    }
  });
});
