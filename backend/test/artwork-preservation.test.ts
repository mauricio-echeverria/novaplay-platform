import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FrameArtworkService } from '../src/library/artwork/FrameArtworkService.js';
import { GENERATOR_VERSION, GeneratedStore } from '../src/library/artwork/GeneratedStore.js';
import { ffmpegTools, makeTestVideo } from './helpers.js';

const SID = 'aabbccddeeff';
const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await fs.rm(dirs.pop()!, { recursive: true, force: true });
});

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'np-art-'));
  dirs.push(root);
  const video = path.join(root, 'S01E01.mp4');
  await makeTestVideo(video, { seconds: 20, size: '640x360' });
  const store = new GeneratedStore(path.join(root, 'gen'));
  const svc = new FrameArtworkService(store, ffmpegTools!);
  const episodes = [{ absPath: video, season: 1, number: 1, duration: 20 }];
  const want = { poster: true, backdrop: true, seasons: [] as number[] };
  return { store, svc, episodes, want };
}

describe.skipIf(!ffmpegTools)('preservación de carátulas generadas (Fase 6)', () => {
  it('un cambio de versión del generador o de título NO regenera lo que ya existe', async () => {
    const { store, svc, episodes, want } = await setup();
    expect(await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want })).toBe(true);
    const before = await fs.readFile(store.file(SID, 'poster.jpg'));
    const meta = store.readMeta(SID)!;
    await store.writeMeta(SID, { ...meta, version: GENERATOR_VERSION - 1 }); // generador "antiguo"
    expect(await svc.generate({ seriesId: SID, name: 'Serie A (título nuevo)', episodes, want })).toBe(false);
    expect((await fs.readFile(store.file(SID, 'poster.jpg'))).equals(before)).toBe(true);
  });

  it('la regeneración explícita archiva siempre la versión anterior (recuperable)', async () => {
    const { store, svc, episodes, want } = await setup();
    await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want });
    await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want, force: { poster: true } }); // origin 'auto' por defecto
    const hist = await store.listHistory(SID);
    expect(hist.some((h) => h.kind === 'poster')).toBe(true);
    expect(hist.some((h) => h.kind === 'backdrop')).toBe(false);
  });

  it('una carátula elegida por el administrador queda fijada ante cualquier regeneración automática', async () => {
    const { store, svc, episodes, want } = await setup();
    await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want });
    const meta = store.readMeta(SID)!;
    meta.origin!.poster = { kind: 'admin-selected', at: Date.now() };
    await store.writeMeta(SID, { ...meta, version: GENERATOR_VERSION - 1 });
    await fs.rm(store.file(SID, 'backdrop.jpg'));
    const before = await fs.readFile(store.file(SID, 'poster.jpg'));
    await svc.generate({ seriesId: SID, name: 'Otro título', episodes, want }); // solo repone el backdrop que faltaba
    expect((await fs.readFile(store.file(SID, 'poster.jpg'))).equals(before)).toBe(true);
    expect(store.readMeta(SID)!.origin!.poster!.kind).toBe('admin-selected');
  });

  it('una carátula bloqueada (locked) no se sustituye aunque su origen sea automático', async () => {
    const { store, svc, episodes, want } = await setup();
    await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want });
    const meta = store.readMeta(SID)!;
    meta.origin!.backdrop = { ...meta.origin!.backdrop!, locked: true };
    await store.writeMeta(SID, { ...meta, version: GENERATOR_VERSION - 1 });
    await fs.rm(store.file(SID, 'poster.jpg'));
    const before = await fs.readFile(store.file(SID, 'backdrop.jpg'));
    await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want });
    expect((await fs.readFile(store.file(SID, 'backdrop.jpg'))).equals(before)).toBe(true);
  });

  it('registra procedencia (sha256, versión) y recompone el poster desde la base sin reelegir fotograma', async () => {
    const { store, svc, episodes, want } = await setup();
    await svc.generate({ seriesId: SID, name: 'Serie A', episodes, want });
    const o1 = store.readMeta(SID)!.origin!.poster!;
    expect(o1.generator).toBe(GENERATOR_VERSION);
    expect(o1.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await svc.recompose(SID, 'Serie A')).toBe(true);
    const o2 = store.readMeta(SID)!.origin!.poster!;
    expect(o2.source).toEqual(o1.source); // mismo fotograma
    expect(o2.previous).toBeTruthy(); // la versión anterior quedó archivada
    expect((await store.listHistory(SID)).some((h) => h.file === o2.previous)).toBe(true);
    await fs.rm(store.file(SID, 'poster-base.jpg'));
    expect(await svc.recompose(SID, 'Serie A')).toBe(false); // posters antiguos: sin base, no se recomponen
  });
});
