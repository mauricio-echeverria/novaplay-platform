import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MetadataStore } from '../src/library/metadata/MetadataStore.js';
import { hashPassword } from '../src/security/password.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const PW = 'una-contrasena-larga-123';
const A = Buffer.alloc(4096, 1);
const B = Buffer.alloc(4096, 2);

describe('Editor de metadatos, integridad, duplicados y copias (HTTP)', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let jar = '';
  let csrf = '';
  let sid = '';
  let dir = '';
  const get = (p: string) => request(h.app).get(`/api/admin/${p}`).set('Cookie', jar);
  const send = (m: 'post' | 'put', p: string, body: object = {}) => request(h.app)[m](`/api/admin/${p}`).set('Cookie', jar).set('X-CSRF-Token', csrf).send(body);

  beforeAll(async () => {
    ctx = await makeTempLibrary({
      'Serie X/Season 01/S01E01.mp4': A,
      'Serie X/Season 01/S01E02.mp4': A, // copia exacta del E01 (distinto episodio)
      'Serie X/Season 01/S01E04.mp4': B, // hueco: falta E03
      'Serie X/Season 01/S01E05.mp4': Buffer.alloc(0), // vacío
      'Serie X/metadata.json': JSON.stringify({ title: 'Serie X', description: 'Original', genres: ['Acción'], customField: 'se conserva' }),
    });
    dir = path.join(ctx.mediaRoot, 'Serie X');
    h = await makeApp(ctx.mediaRoot);
    await fs.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword(PW) }), { mode: 0o600 });
    const ok = await request(h.app).post('/api/admin/auth/login').send({ password: PW });
    jar = (ok.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    csrf = ok.body.csrfToken as string;
    sid = h.library.listSeries()[0]!.id;
  });
  afterAll(async () => {
    h.app.services.stop();
    await ctx.cleanup();
  });

  it('exige sesión, CSRF y confirmación; no acepta campos ni valores inválidos', async () => {
    expect((await request(h.app).get(`/api/admin/metadata/series/${sid}`)).status).toBe(401);
    expect((await request(h.app).put(`/api/admin/metadata/series/${sid}`).set('Cookie', jar).send({ patch: {}, confirm: true })).status).toBe(403);
    expect((await send('put', `metadata/series/${sid}`, { patch: { year: 2020 } })).status).toBe(400); // sin confirm
    expect((await send('put', `metadata/series/${sid}`, { patch: { id: 'x' }, confirm: true })).status).toBe(400);
    expect((await send('put', `metadata/series/${sid}`, { patch: { year: 'abc' }, confirm: true })).status).toBe(400);
    expect((await send('put', `metadata/series/zzzz`, { patch: {}, confirm: true })).status).toBe(400);
  });

  it('edita la serie, conserva campos ajenos, guarda historial y refresca el catálogo', async () => {
    const r = await send('put', `metadata/series/${sid}`, { patch: { description: 'Nueva sinopsis', year: 2021, studio: 'Estudio Z', genres: ['Drama', 'Aventura'] }, confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.changed.sort()).toEqual(['description', 'genres', 'studio', 'year']);
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, 'metadata.json'), 'utf8'));
    expect(onDisk.customField).toBe('se conserva');
    expect(onDisk.description).toBe('Nueva sinopsis');
    expect(h.library.getSeries(sid)?.description).toBe('Nueva sinopsis'); // catálogo actualizado al instante
    const hist = (await get(`metadata/series/${sid}/history`)).body as Array<{ file: string; version: string }>;
    expect(hist.length).toBe(1);
    // Restaurar devuelve la sinopsis original.
    expect((await send('post', `metadata/series/${sid}/restore`, { file: 'metadata', version: hist[0]!.version, confirm: true })).status).toBe(200);
    expect(JSON.parse(await fs.readFile(path.join(dir, 'metadata.json'), 'utf8')).description).toBe('Original');
    expect((await get(`metadata/series/${sid}/history`)).body.length).toBe(2); // la restauración también es reversible
    expect((await fs.readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]); // sin temporales
    expect((await send('post', `metadata/series/${sid}/restore`, { file: 'metadata', version: '../../etc', confirm: true })).status).toBe(400);
  });

  it('episodios: valida claves reales, no pisa sin autorización y respeta overwrite', async () => {
    const e = await send('put', `metadata/series/${sid}/episodes`, { changes: { S01E01: { title: 'Primero', description: 'Sinopsis 1' }, S01E99: { title: 'No existe' }, S01E02: null }, confirm: true, sources: ['https://ejemplo.org/lista'] });
    expect(e.status).toBe(200);
    expect(e.body.written).toBe(1);
    expect(e.body.rejected.map((x: { key: string }) => x.key)).toEqual(['S01E99']);
    // Sin overwrite no se pisa el título existente
    const again = await send('put', `metadata/series/${sid}/episodes`, { changes: { S01E01: { title: 'Cambiado' } }, confirm: true });
    expect(again.body.written).toBe(0);
    expect(again.body.skipped).toBe(1);
    expect(h.library.getSeries(sid)?.seasons[0]!.episodes[0]!.title).toBe('Primero');
    const forced = await send('put', `metadata/series/${sid}/episodes`, { changes: { S01E01: { title: 'Cambiado' } }, overwrite: true, confirm: true });
    expect(forced.body.written).toBe(1);
    expect(h.library.getSeries(sid)?.seasons[0]!.episodes[0]!.title).toBe('Cambiado');
  });

  it('importación: previsualiza sin escribir, aplica solo con confirmación y exporta', async () => {
    const draft = { sources: ['https://ejemplo.org/x'], episodes: { S01E01: { title: 'Otro', description: 'Sinopsis 1' }, S01E04: { title: 'Cuarto' }, S09E09: { title: 'Fantasma' }, basura: { title: 'x' } } };
    const before = await fs.readFile(path.join(dir, 'episodes.json'), 'utf8');
    const p = await send('post', `metadata/series/${sid}/import`, { draft });
    expect(p.status).toBe(200);
    expect(p.body.applied).toBe(false);
    expect(p.body.add).toEqual([{ key: 'S01E04', fields: ['title'] }]);
    expect(p.body.conflicts).toEqual([expect.objectContaining({ key: 'S01E01', field: 'title' })]);
    expect(p.body.rejected.map((x: { key: string }) => x.key).sort()).toEqual(['S09E09', 'basura']);
    expect(await fs.readFile(path.join(dir, 'episodes.json'), 'utf8')).toBe(before);
    expect((await send('post', `metadata/series/${sid}/import`, { draft, apply: true })).status).toBe(400); // sin confirm
    const ap = await send('post', `metadata/series/${sid}/import`, { draft, apply: true, confirm: true });
    expect(ap.body.written).toBe(1);
    const ex = await get(`metadata/series/${sid}/export`);
    expect(Object.keys(ex.body.episodes).sort()).toEqual(['S01E01', 'S01E04']);
    expect(ex.body.episodes.S01E01.title).toBe('Cambiado'); // el conflicto no se aplicó
    expect((await send('post', `metadata/series/${sid}/import`, { draft: { nada: 1 } })).status).toBe(400);
  });

  it('JSON existente corrupto: no se sobrescribe y se informa', async () => {
    await fs.writeFile(path.join(dir, 'episodes.json'), '{ roto');
    const r = await send('put', `metadata/series/${sid}/episodes`, { changes: { S01E01: { title: 'X' } }, confirm: true });
    expect(r.status).toBe(422);
    expect(await fs.readFile(path.join(dir, 'episodes.json'), 'utf8')).toBe('{ roto');
    const integ = (await send('post', 'library/integrity/run', {})).body;
    expect(integ.totals.invalidMetadata).toBe(1);
    // Restaurar una versión sana resuelve el problema
    const hist = (await get(`metadata/series/${sid}/history`)).body as Array<{ file: string; version: string; absent: boolean }>;
    const good = hist.find((x) => x.file === 'episodes' && !x.absent)!;
    expect((await send('post', `metadata/series/${sid}/restore`, { file: 'episodes', version: good.version, confirm: true })).status).toBe(200);
    expect((await send('post', 'library/integrity/run', {})).body.totals.invalidMetadata).toBe(0);
  });

  it('integridad: el archivo vacío es crítico y NO reproducible; huecos y metadatos', async () => {
    const r = (await send('post', 'library/integrity/run', {})).body;
    expect(r.level).toBe('critical');
    expect(r.totals.detected).toBe(4);
    expect(r.totals.empty).toBe(1);
    expect(r.totals.valid).toBe(3);
    expect(r.totals.missingEpisodes).toBe(1); // E03
    const empty = r.items.find((i: { kind: string }) => i.kind === 'empty');
    expect(empty).toMatchObject({ code: 'S01E05', level: 'critical' });
    const first = empty.firstSeenAt;
    expect((await send('post', 'library/integrity/run', {})).body.items.find((i: { kind: string }) => i.kind === 'empty').firstSeenAt).toBe(first); // se conserva
    // Catálogo y streaming: contenido no disponible en vez de reproducir un archivo vacío.
    const ep = h.library.getSeries(sid)!.seasons[0]!.episodes.find((e) => e.number === 5)!;
    expect(ep.available).toBe(false);
    expect(ep.playable).toBe(false);
    const st = await request(h.app).get(ep.streamUrl);
    expect(st.status).toBe(422);
    expect(st.body.error.code).toBe('EMPTY_FILE');
  });

  it('duplicados: agrupa por tamaño, hash solo de candidatos, reutiliza hashes y no borra nada', async () => {
    expect((await send('post', 'library/duplicates/scan')).status).toBe(202);
    await h.app.services.duplicates.idle();
    const s = (await get('library/duplicates')).body;
    expect(s.state).toBe('done');
    const rep = s.report;
    expect(rep.candidateFiles).toBe(3); // E01, E02 y E04 pesan lo mismo; solo E01/E02 son idénticos
    expect(rep.exact).toHaveLength(1);
    expect(rep.exact[0].files.map((f: { code: string }) => f.code).sort()).toEqual(['S01E01', 'S01E02']);
    expect(rep.exact[0].sameEpisode).toBe(false);
    expect(rep.reclaimableBytes).toBe(4096);
    await send('post', 'library/duplicates/scan');
    await h.app.services.duplicates.idle();
    expect((await get('library/duplicates')).body.report.reusedHashes).toBeGreaterThan(0);
    expect((await fs.readdir(path.join(dir, 'Season 01'))).length).toBe(4);
  });

  it('copia de la aplicación: manifiesto con SHA-256, sin vídeos ni credenciales', async () => {
    const r = await send('post', 'backups/app');
    expect(r.status).toBe(200);
    const bdir = path.join(h.config.dataDir, 'backups', r.body.name as string);
    const m = JSON.parse(await fs.readFile(path.join(bdir, 'manifest.json'), 'utf8'));
    expect(m.includesMedia).toBe(false);
    const paths = m.files.map((f: { path: string }) => f.path) as string[];
    expect(paths).toContain('series/Serie X/metadata.json');
    expect(paths).toContain('data/novaplay.db');
    expect(paths.some((p) => /\.(mp4|mkv|avi)$/.test(p))).toBe(false);
    expect(paths.some((p) => p.includes('admin.json'))).toBe(false);
    expect(await fs.readFile(path.join(bdir, 'config', 'effective-config.json'), 'utf8')).not.toMatch(/adminPasswordHash/);
    expect((await get('backups')).body.app[0].name).toBe(r.body.name);
    expect((await get('system')).body.storage.emptyFiles).toBe(1);
  });
});

describe('MetadataStore: concurrencia', () => {
  it('escrituras simultáneas sobre la misma serie no se pierden', async () => {
    const ctx = await makeTempLibrary({ 'S/Season 01/S01E01.mp4': A, 'S/Season 01/S01E02.mp4': B });
    const { seriesId } = await import('../src/library/ids.js');
    const store = new MetadataStore(ctx.mediaRoot, path.join(ctx.root, 'hist'));
    const id = seriesId('S');
    const keys = new Set(['S01E01', 'S01E02']);
    await Promise.all([
      store.updateEpisodes(id, keys, { S01E01: { title: 'Uno' } }, { overwrite: false }, 't'),
      store.updateEpisodes(id, keys, { S01E02: { title: 'Dos' } }, { overwrite: false }, 't'),
    ]);
    const { episodes } = await store.readEpisodes(id);
    expect(episodes.S01E01?.title).toBe('Uno');
    expect(episodes.S01E02?.title).toBe('Dos');
    await ctx.cleanup();
  });
});
