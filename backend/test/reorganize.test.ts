import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
// @ts-ignore script .mjs sin tipos
import { parseEpisode, seasonFromFolder, stripReleaseNoise } from '../../scripts/reorganize-series.mjs';
import { legacyEpisodeId } from '../src/library/ids.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const run = promisify(execFile);
const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/reorganize-series.mjs');
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function lib(files: Record<string, string | Buffer>) {
  const l = await makeTempLibrary(files);
  cleanups.push(l.cleanup);
  return l;
}
const cli = async (l: { root: string }, series: string, ...args: string[]) => {
  const env = { ...process.env, DATA_DIR: path.join(l.root, 'data') };
  try {
    const r = await run('node', [SCRIPT, path.join(l.root, 'serie', series), ...args], { env });
    return { code: 0, out: r.stdout, err: r.stderr };
  } catch (e) {
    const x = e as { code: number; stdout: string; stderr: string };
    return { code: x.code, out: x.stdout, err: x.stderr };
  }
};
const sha = async (f: string) => createHash('sha256').update(await fs.readFile(f)).digest('hex');
const tree = async (dir: string) => (await fs.readdir(dir, { recursive: true })).sort();

describe('parseEpisode / seasonFromFolder', () => {
  it('reconoce los formatos habituales', () => {
    expect(parseEpisode('S01E05.mp4')).toEqual({ season: 1, episode: 5 });
    expect(parseEpisode('s2e10 - Título.mkv')).toEqual({ season: 2, episode: 10 });
    expect(parseEpisode('03x07.mp4')).toEqual({ season: 3, episode: 7 });
    expect(parseEpisode('Episodio 4.mp4')).toEqual({ episode: 4 });
    expect(parseEpisode('Neon Genesis Evangelion - 01.mp4')).toEqual({ episode: 1 });
    expect(parseEpisode('Log Horizon II 12.mp4')).toEqual({ episode: 12 });
  });
  it('reconoce "SIGLA - N - Título" y número inicial con título', () => {
    expect(parseEpisode('DBZ - 117 - Krilin le propone matrimonio a Maron.avi')).toEqual({ episode: 117 });
    expect(parseEpisode('DBZ - 280 - Goku, tú eres el número 1..avi')).toEqual({ episode: 280 });
    expect(parseEpisode('007_ox_satan_en_la_montana_de_fuego.mp4')).toEqual({ episode: 7 });
    expect(parseEpisode('019 El Gran Torneo De Las Artes Marciales.mp4')).toEqual({ episode: 19 });
    expect(parseEpisode('110 픵 Puedes Goku!.mp4')).toEqual({ episode: 110 });
    expect(parseEpisode('1.0 - Algo.mp4')).toBeNull();
  });
  it('reconoce S02-05, etiquetas mal cerradas, _NN_ y (N)', () => {
    expect(parseEpisode('[Sedamaru] Martin Mystèri S03-01.mkv')).toEqual({ season: 3, episode: 1 });
    expect(parseEpisode('[TK] Dr. Stone - Stone Wars S2 - 04 [BD][DUAL][Animelv.net].mkv')).toEqual({ season: 2, episode: 4 });
    expect(parseEpisode('Kaiju No 8 - 01 [BD][1080P][DUAL][]Animelv.net].mkv')).toEqual({ episode: 1 });
    expect(parseEpisode('Paseando_Con_Dinosaurios_05__Espiritus_del_bosque_BY_X.mp4')).toEqual({ episode: 5 });
    expect(parseEpisode('Hellsing (12).mp4')).toEqual({ episode: 12 });
    expect(parseEpisode('[A-Kei] Solo Leveling - 07.5 [1080p][Animelv.net].mp4')).toBeNull();
  });
  it('no confunde películas ni decimales con episodios', () => {
    expect(parseEpisode('Evangelion 1.0 - You Are [Not] Alone.mp4')).toBeNull();
    expect(parseEpisode('Evangelion 2.0.mp4')).toBeNull();
    expect(parseEpisode('Película final.mp4')).toBeNull();
  });
  it('carpetas', () => {
    expect(seasonFromFolder('Season 02')).toBe(2);
    expect(seasonFromFolder('Temporada 3')).toBe(3);
    expect(seasonFromFolder('S04')).toBe(4);
    expect(seasonFromFolder('Specials')).toBe(0);
    expect(seasonFromFolder('Especiales')).toBe(0);
    expect(seasonFromFolder('Extras raros')).toBeNull();
  });
});

describe('reorganize-series.mjs (CLI)', () => {
  it('simulación por defecto: no toca nada ni escribe manifiesto', async () => {
    const l = await lib({ 'S/S - 01.mp4': 'a', 'S/S - 02.mp4': 'b' });
    const before = await tree(l.mediaRoot);
    const r = await cli(l, 'S');
    expect(r.code).toBe(0);
    expect(r.out).toContain('simulación');
    expect(await tree(l.mediaRoot)).toEqual(before);
    await expect(fs.stat(path.join(l.root, 'data', 'reorg'))).rejects.toThrow();
  });

  it('--apply mueve, conserva extensión y numeración (sin rellenar huecos), verifica SHA-256 y escribe manifiesto', async () => {
    const l = await lib({ 'S/S - 01.mp4': 'uno', 'S/S - 03.mkv': 'tres', 'S/.DS_Store': 'x' });
    const h1 = await sha(path.join(l.mediaRoot, 'S/S - 01.mp4'));
    const r = await cli(l, 'S', '--apply');
    expect(r.code).toBe(0);
    expect(await sha(path.join(l.mediaRoot, 'S/Season 01/S01E01.mp4'))).toBe(h1);
    expect((await tree(path.join(l.mediaRoot, 'S/Season 01'))).join()).toBe('S01E01.mp4,S01E03.mkv'); // E02 no se inventa
    const manifests = (await fs.readdir(path.join(l.root, 'data/reorg'))).filter((f) => f.endsWith('.json'));
    expect(manifests).toHaveLength(1);
    const m = JSON.parse(await fs.readFile(path.join(l.root, 'data/reorg', manifests[0]!), 'utf8'));
    expect(m.moves.every((x: { verified: boolean }) => x.verified)).toBe(true);
  });

  it('idempotente: una serie ya organizada no cambia ni genera manifiesto', async () => {
    const l = await lib({ 'S/Season 01/S01E01.mp4': 'a', 'S/Season 02/S02E01 - Título.mp4': 'b', 'S/Specials/S00E01 - Peli.mp4': 'c' });
    const before = await tree(l.mediaRoot);
    for (const flag of [[], ['--apply']]) {
      const r = await cli(l, 'S', ...flag);
      expect(r.code).toBe(0);
      expect(r.out).toContain('Nada que hacer');
    }
    expect(await tree(l.mediaRoot)).toEqual(before);
    await expect(fs.stat(path.join(l.root, 'data', 'reorg'))).rejects.toThrow();
  });

  it('dos ejecuciones seguidas: la segunda no hace nada', async () => {
    const l = await lib({ 'S/S 01.mp4': 'a', 'S/S 02.mp4': 'b' });
    expect((await cli(l, 'S', '--apply')).code).toBe(0);
    const after = await tree(l.mediaRoot);
    const again = await cli(l, 'S', '--apply');
    expect(again.out).toContain('Nada que hacer');
    expect(await tree(l.mediaRoot)).toEqual(after);
    expect((await fs.readdir(path.join(l.root, 'data/reorg'))).filter((f) => f.endsWith('.json'))).toHaveLength(1);
  });

  it('aborta SIN mover nada ante duplicados, destino existente, carpeta/archivo contradictorios y nombres sin número', async () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['duplicado', { 'S/S - 01.mp4': 'a', 'S/Episodio 1.mkv': 'b' }],
      ['destino existente', { 'S/S - 01.mp4': 'a', 'S/Season 01/S01E01.mp4': 'b' }],
      ['carpeta vs archivo', { 'S/Season 02/S01E05.mp4': 'a' }],
      ['sin número', { 'S/Película.mp4': 'a', 'S/S - 01.mp4': 'b' }],
      ['carpeta desconocida', { 'S/Cosas/S - 01.mp4': 'a' }],
    ];
    for (const [name, files] of cases) {
      const l = await lib(files);
      const before = await tree(l.mediaRoot);
      const r = await cli(l, 'S', '--apply');
      expect(r.code, name).toBe(2);
      expect(await tree(l.mediaRoot), name).toEqual(before);
    }
  });

  it('--special envía películas/OVAs a Specials (conservando el título) y --skip los deja', async () => {
    const l = await lib({ 'S/S - 01.mp4': 'a', 'S/Movie [Not] Alone.mp4': 'm', 'S/Bonus.mp4': 'b' });
    const r = await cli(l, 'S', '--apply', '--special', 'Movie [Not] Alone.mp4=1', '--skip', 'Bonus.mp4');
    expect(r.code).toBe(0);
    expect((await tree(l.mediaRoot)).filter((f) => f.endsWith('.mp4'))).toEqual(['S/Bonus.mp4', 'S/Season 01/S01E01.mp4', 'S/Specials/S00E01 - Movie [Not] Alone.mp4']);
  });

  it('--season fuerza la temporada de una carpeta y limpia la carpeta vieja solo si queda vacía', async () => {
    const l = await lib({ 'S/S - 01.mp4': 'a', 'S/S II/S II - 01.mp4': 'b', 'S/S II/notas.txt': 'no borrar' });
    const r = await cli(l, 'S', '--apply', '--season', 'S II=2');
    expect(r.code).toBe(0);
    expect(await tree(path.join(l.mediaRoot, 'S/S II'))).toEqual(['notas.txt']); // conservada: no estaba vacía
    expect(await tree(path.join(l.mediaRoot, 'S/Season 02'))).toEqual(['S02E01.mp4']);
  });

  it('el escáner no mueve nada: solo lee (la reorganización es solo del script)', async () => {
    const l = await lib({ 'S/S - 01.mp4': 'a' });
    const before = await tree(l.mediaRoot);
    const { library } = await makeApp(l.mediaRoot);
    await library.refresh();
    expect(await tree(l.mediaRoot)).toEqual(before);
  });
});

describe('migración del progreso (fromId en el manifiesto)', () => {
  it('el manifiesto expone la migración y el servidor no pisa IDs válidos actuales', async () => {
    const l = await lib({ 'S/Season 01/S01E01.mp4': Buffer.alloc(100, 1), 'S/Season 01/S01E02.mp4': Buffer.alloc(100, 2) });
    const { library } = await makeApp(l.mediaRoot);
    const eps = library.getSeries(library.listSeries()[0]!.id)!.seasons[0]!.episodes;
    const [e1, e2] = [eps[0]!, eps[1]!];
    await fs.mkdir(path.join(l.root, 'data/reorg'), { recursive: true });
    await fs.writeFile(
      path.join(l.root, 'data/reorg/s.json'),
      JSON.stringify({
        series: 'S',
        appliedAt: '2026-01-01T00:00:00.000Z',
        // fromId del episodio 1 = ID real del 2 (colisión típica al renumerar) y un ID antiguo que ya no existe.
        moves: [
          { from: 'a.mp4', to: 'Season 01/S01E01.mp4', fromId: e2.id },
          { from: 'b.mp4', to: 'Season 01/S01E02.mp4', fromId: 'abcdefabcdef' },
        ],
      }),
    );
    const { app } = await makeApp(l.mediaRoot);
    const { body } = await request(app).get('/api/library/aliases').expect(200);
    expect(body.migrations[0].map[e2.id]).toBe(e1.id); // la migración (cliente) conoce la colisión…
    expect(body.aliases[e2.id]).toBeUndefined(); // …pero el servidor no desvía un ID que hoy es real
    expect(body.aliases['abcdefabcdef']).toBe(e2.id);
    expect(legacyEpisodeId('x', 'y')).toMatch(/^[a-f0-9]{12}$/);
    await request(app).get(`/api/stream/${e2.id}`).set('Range', 'bytes=0-9').expect(206);
  });
});

describe('etiquetas de release en nombres de archivo', () => {
  it('ignora [grupo] y [sitio] en los bordes y marcas de cierre', () => {
    expect(parseEpisode('[MLF] Goblin Slayer 01 [animelv.net].mp4')).toEqual({ episode: 1 });
    expect(parseEpisode('[MLF] Goblin Slayer 12 FIN [animelv.net].mp4')).toEqual({ episode: 12 });
    expect(parseEpisode('[Grupo] Serie - 07 (1080p).mkv')).toEqual({ episode: 7 });
    expect(parseEpisode('Serie 24 END.mp4')).toEqual({ episode: 24 });
  });
  it('no confunde decimales, OVAs ni títulos con corchetes internos', () => {
    expect(parseEpisode('Evangelion 1.0 - You Are [Not] Alone.mp4')).toBeNull();
    expect(parseEpisode('Akikan Ova.mp4')).toBeNull();
    expect(parseEpisode('Serie [1080p].mp4')).toBeNull();
    expect(stripReleaseNoise('Evangelion 2.0 You Can [Not] Advance')).toBe('Evangelion 2.0 You Can [Not] Advance');
  });
});

describe('--revert', () => {
  const files = { 'Serie/Serie 1.mp4': 'uno', 'Serie/Serie 2.mp4': 'dos', 'Serie/Serie Parte Dos/Serie Parte Dos 1.mp4': 'tres' };
  const args = ['--apply', '--season', 'Serie Parte Dos=2', '--catalog', 'http://127.0.0.1:9'];
  const manifestOf = async (l: { root: string }) => {
    const dir = path.join(l.root, 'data', 'reorg');
    const f = (await fs.readdir(dir)).find((n) => n.endsWith('.json'))!;
    return path.join(dir, f);
  };
  const revert = async (l: { root: string }, manifest: string, apply: boolean) => {
    const env = { ...process.env, DATA_DIR: path.join(l.root, 'data'), MEDIA_ROOT: path.join(l.root, 'serie') };
    try {
      const r = await run('node', [SCRIPT, '--revert', manifest, ...(apply ? ['--apply'] : [])], { env });
      return { code: 0, out: r.stdout };
    } catch (e) {
      return { code: (e as { code: number }).code, out: (e as { stdout: string }).stdout };
    }
  };

  it('devuelve cada archivo a su sitio idéntico y retira el manifiesto', async () => {
    const l = await lib(files);
    const before = await tree(path.join(l.root, 'serie'));
    const hashes = await Promise.all(['Serie 1.mp4', 'Serie 2.mp4'].map((f) => sha(path.join(l.root, 'serie/Serie', f))));
    expect((await cli(l, 'Serie', ...args)).code).toBe(0);
    expect(await tree(path.join(l.root, 'serie', 'Serie'))).toContain('Season 02/S02E01.mp4');
    const manifest = await manifestOf(l);

    // simulación: no toca nada
    const dry = await revert(l, manifest, false);
    expect(dry.code).toBe(0);
    expect(await tree(path.join(l.root, 'serie', 'Serie'))).toContain('Season 02/S02E01.mp4');

    expect((await revert(l, manifest, true)).code).toBe(0);
    expect(await tree(path.join(l.root, 'serie'))).toEqual(before);
    expect(await Promise.all(['Serie 1.mp4', 'Serie 2.mp4'].map((f) => sha(path.join(l.root, 'serie/Serie', f))))).toEqual(hashes);
    const left = await fs.readdir(path.join(l.root, 'data', 'reorg'));
    expect(left.some((n) => n.endsWith('.json'))).toBe(false);
    expect(left.some((n) => n.endsWith('.json.reverted'))).toBe(true);
  });

  it('se niega si un archivo cambió o si el origen está ocupado (no sobrescribe)', async () => {
    const l = await lib(files);
    await cli(l, 'Serie', ...args);
    const manifest = await manifestOf(l);
    await fs.writeFile(path.join(l.root, 'serie/Serie/Season 01/S01E01.mp4'), 'modificado');
    const r = await revert(l, manifest, true);
    expect(r.code).toBe(2);
    expect(await fs.readFile(path.join(l.root, 'serie/Serie/Season 01/S01E01.mp4'), 'utf8')).toBe('modificado');
    expect(await fs.readdir(path.join(l.root, 'serie/Serie/Season 02'))).toEqual(['S02E01.mp4']);
  });
});
