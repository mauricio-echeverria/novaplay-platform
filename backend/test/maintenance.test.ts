import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlaybackCache } from '../src/playback/PlaybackCache.js';
import { Db } from '../src/persistence/db.js';
import { hashPassword } from '../src/security/password.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const PW = 'una-contrasena-larga-123';
const BYTES = Buffer.alloc(2048, 7);

describe('mantenimiento del Control Center', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let jar = '';
  let csrf = '';
  beforeAll(async () => {
    ctx = await makeTempLibrary({ 'Serie X/Temporada 01/S01E01.mp4': BYTES });
    h = await makeApp(ctx.mediaRoot);
    await fs.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword(PW) }), { mode: 0o600 });
    const ok = await request(h.app).post('/api/admin/auth/login').send({ password: PW });
    jar = (ok.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    csrf = ok.body.csrfToken as string;
  });
  afterAll(async () => {
    h.app.services.stop();
    await ctx.cleanup();
  });
  const post = (p: string, body: object = {}) => request(h.app).post(`/api/admin/${p}`).set('Cookie', jar).set('X-CSRF-Token', csrf).send(body);

  it('cobertura de metadatos: totales coherentes y sin auth → 401', async () => {
    expect((await request(h.app).get('/api/admin/metadata/coverage')).status).toBe(401);
    const r = await request(h.app).get('/api/admin/metadata/coverage').set('Cookie', jar);
    expect(r.status).toBe(200);
    expect(r.body.totals.series).toBe(1);
    expect(r.body.totals.episodes).toBe(1);
    expect(r.body.series[0].titledPct).toBeGreaterThanOrEqual(0);
  });

  it('limpiar caché exige confirmación y CSRF', async () => {
    expect((await request(h.app).post('/api/admin/cache/clear').set('Cookie', jar).send({ confirm: true })).status).toBe(403);
    expect((await post('cache/clear')).status).toBe(400);
    const r = await post('cache/clear', { confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.removed).toBe(0);
  });

  it('backup consistente de SQLite; no sobrescribe', async () => {
    const r = await post('db/backup');
    expect(r.status).toBe(200);
    const file = path.join(h.config.dataDir, r.body.file as string);
    const copy = new Db(file);
    expect(copy.schemaVersion).toBe(h.app.services.db.schemaVersion);
    copy.close();
    expect(() => h.app.services.db.backupTo(file)).toThrow();
  });
});

describe('PlaybackCache.clearUnprotected', () => {
  it('borra lo regenerable y conserva lo protegido', async () => {
    const dir = await fs.mkdtemp(path.join((await import('node:os')).tmpdir(), 'pc-'));
    let t = 1_000_000_000;
    const cache = new PlaybackCache(dir, 1e12, () => t);
    await cache.init();
    const meta = (key: string) => ({ key, episodeId: 'ep1', bytes: 10, lastUsed: 0, createdAt: 0 }) as never;
    for (const key of ['a'.repeat(16), 'b'.repeat(16)]) {
      await fs.mkdir(path.join(dir, 'ep1'), { recursive: true });
      await fs.writeFile(cache.file('ep1', key), 'x'.repeat(10));
      await fs.writeFile(cache.file('ep1', key).replace(/\.mp4$/, '.json'), JSON.stringify(meta(key)));
    }
    t += 3_600_000;
    cache.acquire('b'.repeat(16));
    const out = await cache.clearUnprotected();
    expect(out).toMatchObject({ removed: 1, kept: 1 });
    await expect(fs.stat(cache.file('ep1', 'a'.repeat(16)))).rejects.toThrow();
    await expect(fs.stat(cache.file('ep1', 'b'.repeat(16)))).resolves.toBeTruthy();
    await fs.rm(dir, { recursive: true, force: true });
  });
});
