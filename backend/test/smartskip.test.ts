import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bestMatch, FRAME_SEC, fingerprint, SAMPLE_RATE } from '../src/smartskip/fingerprint.js';

/** PRNG determinista. */
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

/** «Música»: notas de 0,2 s con 3 parciales aleatorios entre 300 y 3000 Hz, más algo de ruido. */
function music(seconds: number, seed: number, gain = 1): Int16Array {
  const r = rng(seed);
  const n = Math.floor(seconds * SAMPLE_RATE);
  const out = new Int16Array(n);
  const note = Math.floor(0.2 * SAMPLE_RATE);
  for (let k = 0; k * note < n; k++) {
    const fs = [0, 1, 2].map(() => 300 + r() * 2700);
    for (let i = 0; i < note && k * note + i < n; i++) {
      const t = (k * note + i) / SAMPLE_RATE;
      let v = 0;
      for (const f of fs) v += Math.sin(2 * Math.PI * f * t) / 3;
      out[k * note + i] = Math.round((v * 0.5 + (r() - 0.5) * 0.05) * 20000 * gain);
    }
  }
  return out;
}
const concat = (...parts: Int16Array[]) => { const o = new Int16Array(parts.reduce((a, p) => a + p.length, 0)); let off = 0; for (const p of parts) { o.set(p, off); off += p.length; } return o; };

describe('Smart Skip · huella de audio', () => {
  const intro = music(40, 7);

  it('encuentra el intro común aunque esté en posiciones distintas y con otro volumen', () => {
    const a = concat(music(25, 1), intro, music(60, 2));
    const b = concat(music(70.037, 3), music(40, 7, 0.6), music(30, 4)); // mismo intro, 70 s después y más bajo
    const m = bestMatch(fingerprint(a), fingerprint(b), { minSeconds: 15 });
    expect(m).not.toBeNull();
    expect(Math.abs(m!.aStart * FRAME_SEC - 25)).toBeLessThan(1.5);
    expect(Math.abs(m!.bStart * FRAME_SEC - 70.037)).toBeLessThan(1.5);
    expect(m!.seconds).toBeGreaterThan(34);
    expect(m!.seconds).toBeLessThan(46);
  });

  it('no inventa resultados: episodios sin tramo común no producen coincidencia', () => {
    const a = concat(music(30, 11), music(60, 12));
    const b = concat(music(50, 13), music(40, 14));
    expect(bestMatch(fingerprint(a), fingerprint(b), { minSeconds: 15 })).toBeNull();
  });

  it('ignora un tramo común más corto que el mínimo', () => {
    const a = concat(music(20, 21), music(8, 99), music(30, 22));
    const b = concat(music(40, 23), music(8, 99), music(10, 24));
    expect(bestMatch(fingerprint(a), fingerprint(b), { minSeconds: 15 })).toBeNull();
  });

  it('el silencio no cuenta como coincidencia', () => {
    const a = concat(new Int16Array(SAMPLE_RATE * 40), music(20, 31));
    const b = concat(music(20, 32), new Int16Array(SAMPLE_RATE * 40));
    expect(bestMatch(fingerprint(a), fingerprint(b), { minSeconds: 15 })).toBeNull();
  });
});

// ── Servicio completo: FFmpeg real, audio sintético con intro y créditos compartidos ───────────────
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/persistence/db.js';
import { SegmentService, type EpisodeRef } from '../src/smartskip/SegmentService.js';
import { ffmpegTools } from './helpers.js';
import { run } from '../src/media/tools.js';

function wav(samples: Int16Array): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SAMPLE_RATE, 24); b.writeUInt32LE(SAMPLE_RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  Buffer.from(samples.buffer).copy(b, 44);
  return b;
}

describe.skipIf(!ffmpegTools)('Smart Skip · servicio', () => {
  const INTRO = music(30, 500);
  const CRED = music(24, 600);
  let dir = '';
  const eps: Array<EpisodeRef & { absPath: string }> = [];
  const mk = (db: Db, over: Partial<ConstructorParameters<typeof SegmentService>[0]> = {}) =>
    new SegmentService({
      db, ffmpeg: ffmpegTools!.ffmpeg, tuning: { minEpisodeSeconds: 60, introWindow: 90, creditsWindow: 70 },
      seriesEpisodes: (id) => (id === 'serie1' ? eps : null), seriesName: () => 'Serie de prueba', allSeriesIds: () => ['serie1'],
      episode: (id) => eps.find((e) => e.id === id) ?? null, playbackBusy: () => false, ...over,
    });

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartskip-'));
    // 4 episodios de 140 s: contenido propio + intro (30 s) en posiciones distintas + créditos (24 s) al final. El ep. 4 NO tiene intro.
    const layout = [[12, 1], [25, 2], [8, 3], [null, 4]] as const;
    for (const [off, n] of layout) {
      const pre = off === null ? music(40, 700 + n) : concat(music(off, 700 + n), INTRO);
      const body = music(140 - 24 - pre.length / SAMPLE_RATE, 800 + n);
      const samples = concat(pre, body, CRED);
      const wavPath = path.join(dir, `e${n}.wav`);
      const mp4 = path.join(dir, `e${n}.mp4`);
      await fs.writeFile(wavPath, wav(samples));
      await run(ffmpegTools!.ffmpeg, ['-nostdin', '-loglevel', 'error', '-y', '-i', wavPath, '-c:a', 'aac', mp4], { timeoutMs: 60_000 });
      eps.push({ id: `ep${n}`, seriesId: 'serie1', season: 1, number: n, title: `Episodio ${n}`, durationSeconds: samples.length / SAMPLE_RATE, sizeBytes: 1000 + n, playable: true, absPath: mp4 });
    }
  }, 120_000);
  afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('detecta intro y créditos compartidos, los deja PENDIENTES y no inventa el intro del episodio que no lo tiene', async () => {
    const db = new Db(':memory:');
    const svc = mk(db);
    svc.enqueue('serie1');
    await svc.idle();
    const d = svc.seriesDetail('serie1');
    const intro = (n: number) => d[n - 1]!.segments.find((s) => s.kind === 'intro');
    expect(Math.abs(intro(1)!.start - 12)).toBeLessThan(2);
    expect(Math.abs(intro(2)!.start - 25)).toBeLessThan(2);
    expect(Math.abs(intro(3)!.start - 8)).toBeLessThan(2);
    expect(intro(1)!.end - intro(1)!.start).toBeGreaterThan(24);
    expect(intro(4)).toBeUndefined(); // sin intro: nada inventado
    const credits = d.map((e) => e.segments.find((s) => s.kind === 'credits'));
    expect(credits.every((c) => !!c)).toBe(true);
    for (const e of d) for (const s of e.segments) { expect(s.status).toBe('pending'); expect(s.source).toBe('auto'); expect(s.confidence).toBeGreaterThan(0.2); }
    // El reproductor no ve nada hasta aprobar.
    expect(svc.forPlayer('ep1')).toEqual([]);
    expect(svc.approvePending('serie1', 0.2)).toBeGreaterThan(0);
    expect(svc.forPlayer('ep1').map((s) => s.kind).sort()).toEqual(['credits', 'intro']);
    expect(svc.stats().analyzedEpisodes).toBe(4);
    expect(svc.stats().introsDetected).toBe(3);
    db.close?.();
  }, 120_000);

  it('manual: valida, queda aprobado, se copia a otros episodios y no lo pisa un reprocesado', async () => {
    const db = new Db(':memory:');
    const svc = mk(db);
    expect(() => svc.setManual('ep1', 'intro', 50, 40)).toThrow();
    expect(() => svc.setManual('ep1', 'intro', 0, 9999)).toThrow();
    expect(() => svc.setManual('ep1', 'otro', 0, 30)).toThrow();
    const seg = svc.setManual('ep4', 'intro', 35, 125);
    expect(seg.status).toBe('approved');
    expect(svc.forPlayer('ep4')).toEqual([{ kind: 'intro', start: 35, end: 125 }]);
    expect(svc.applyTo('ep4', 'intro', ['ep1', 'ep2', 'ep404'])).toEqual({ applied: 2, skipped: 1 });
    svc.enqueue('serie1');
    await svc.idle();
    expect(svc.forPlayer('ep4')).toEqual([{ kind: 'intro', start: 35, end: 125 }]); // el manual sobrevive al reprocesado
    svc.setStatus([seg.id], 'disabled');
    expect(svc.forPlayer('ep4').find((s) => s.kind === 'intro')).toBeUndefined(); // desactivado: no se ofrece
    svc.bump('skip_intro');
    expect(svc.stats().skipped.intro).toBe(1);
  }, 120_000);

  it('el análisis cede ante una reproducción activa', async () => {
    const db = new Db(':memory:');
    let busy = true;
    const svc = mk(db, { playbackBusy: () => busy });
    svc.enqueue('serie1');
    await new Promise((r) => setTimeout(r, 400));
    expect(svc.jobState().waitingForPlayback).toBe(true);
    expect(svc.seriesDetail('serie1').every((e) => !e.analyzed)).toBe(true);
    busy = false;
    svc.cancel(); // no esperamos 5 s de sondeo: solo comprobamos que quedó en espera
    await svc.idle();
  }, 30_000);
});
