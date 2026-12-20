import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createArtworkService } from '../src/library/artwork/ArtworkService.js';
import { sanitizeEpisode, sanitizeEpisodes } from '../src/library/metadata/episodes.js';
import { LocalMetadataProvider } from '../src/library/metadata/local.js';
import { scanLibrary } from '../src/library/scanner.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function lib(files: Record<string, string | Buffer>) {
  const l = await makeTempLibrary(files);
  cleanups.push(l.cleanup);
  return l;
}
const scan = (root: string) =>
  scanLibrary(root, new LocalMetadataProvider(), createArtworkService(path.join(root, '..', 'data', 'generated-artwork')));

describe('sanitizeEpisode / sanitizeEpisodes', () => {
  it('conserva solo campos válidos y recorta', () => {
    expect(sanitizeEpisode({ title: '  Hola  ', description: 'Sinopsis', airDate: '2024-04-13', titleOrigin: 'latam', basura: 1 })).toEqual({
      title: 'Hola',
      description: 'Sinopsis',
      airDate: '2024-04-13',
      titleOrigin: 'latam',
    });
  });
  it('descarta fechas imposibles, orígenes desconocidos y títulos genéricos', () => {
    expect(sanitizeEpisode({ title: 'Episodio 3', airDate: '2024-02-31', titleOrigin: 'x' })).toBeUndefined();
    expect(sanitizeEpisode({ title: 'X', airDate: '13/04/2024' })).toEqual({ title: 'X' });
  });
  it('entradas sin datos o de tipo incorrecto => ignoradas', () => {
    expect(sanitizeEpisode(null)).toBeUndefined();
    expect(sanitizeEpisode([])).toBeUndefined();
    expect(sanitizeEpisode({ title: 5, description: {} })).toBeUndefined();
  });
  it('solo acepta claves SxxEyy (nunca títulos como identificador)', () => {
    const m = sanitizeEpisodes({ episodes: { S01E01: { title: 'Uno' }, 's02e116': { title: 'Dos' }, 'Un título': { title: 'No' }, S1: { title: 'No' } } });
    expect([...m.keys()].sort()).toEqual(['1:1', '2:116']);
  });
  it('estructura inválida => mapa vacío', () => {
    expect(sanitizeEpisodes(null).size).toBe(0);
    expect(sanitizeEpisodes({ episodes: [] }).size).toBe(0);
    expect(sanitizeEpisodes('texto').size).toBe(0);
  });
});

describe('episodes.json en el escáner y la API', () => {
  const eps = JSON.stringify({ episodes: { S01E01: { title: 'El comienzo', originalTitle: 'Beginning', description: 'Algo ocurre.', airDate: '2024-04-13' }, S01E03: { description: 'Solo sinopsis.' } } });

  it('aplica títulos y sinopsis; los episodios sin datos siguen siendo «Episodio N»', async () => {
    const l = await lib({ 'Serie/Season 01/S01E01.mp4': 'x', 'Serie/Season 01/S01E02.mp4': 'x', 'Serie/Season 01/S01E03.mp4': 'x', 'Serie/episodes.json': eps });
    const { library } = await makeApp(l.mediaRoot);
    const [s] = library.listSeries();
    const d = library.getSeries(s!.id)!;
    const [e1, e2, e3] = d.seasons[0]!.episodes;
    expect(e1).toMatchObject({ title: 'El comienzo', hasTitle: true, originalTitle: 'Beginning', description: 'Algo ocurre.', airDate: '2024-04-13' });
    expect(e2).toMatchObject({ title: 'Episodio 2', hasTitle: false });
    expect(e2!.description).toBeUndefined();
    expect(e3).toMatchObject({ title: 'Episodio 3', hasTitle: false, description: 'Solo sinopsis.' });
  });

  it('no cambia los IDs de episodio', async () => {
    const a = await lib({ 'Serie/Season 01/S01E01.mp4': 'x' });
    const b = await lib({ 'Serie/Season 01/S01E01.mp4': 'x', 'Serie/episodes.json': eps });
    const [sa] = await scan(a.mediaRoot);
    const [sb] = await scan(b.mediaRoot);
    expect(sb!.episodes[0]!.id).toBe(sa!.episodes[0]!.id);
  });

  it('episodes.json inválido o enorme no rompe la serie', async () => {
    const l = await lib({ 'Rota/Season 01/S01E01.mp4': 'x', 'Rota/episodes.json': '{no es json' });
    const [s] = await scan(l.mediaRoot);
    expect(s!.episodes).toHaveLength(1);
    expect(s!.episodeMeta.size).toBe(0);
  });

  it('especiales (temporada 0) y números de 3 dígitos', async () => {
    const l = await lib({
      'Serie/Specials/S00E01 - Ova.mp4': 'x',
      'Serie/Season 02/S02E116.mp4': 'x',
      'Serie/episodes.json': JSON.stringify({ episodes: { S00E01: { description: 'Un especial.' }, S02E116: { title: 'Muchos' } } }),
    });
    const { library } = await makeApp(l.mediaRoot);
    const d = library.getSeries(library.listSeries()[0]!.id)!;
    const sp = d.seasons.find((x) => x.number === 0)!.episodes[0]!;
    expect(sp).toMatchObject({ title: 'Ova', hasTitle: true, description: 'Un especial.' }); // título del nombre de archivo
    expect(d.seasons.find((x) => x.number === 2)!.episodes[0]).toMatchObject({ title: 'Muchos', hasTitle: true });
  });

  it('búsqueda local por título de episodio (sin acentos) ignora episodios sin título', async () => {
    const l = await lib({ 'Serie/Season 01/S01E01.mp4': 'x', 'Serie/Season 01/S01E02.mp4': 'x', 'Serie/episodes.json': JSON.stringify({ episodes: { S01E01: { title: 'La Cacería' } } }) });
    const { library } = await makeApp(l.mediaRoot);
    expect(library.searchEpisodes('caceria').map((h) => h.title)).toEqual(['La Cacería']);
    expect(library.searchEpisodes('episodio')).toEqual([]);
    expect(library.searchEpisodes('a')).toEqual([]);
  });
});

describe('scripts/episode-metadata.mjs', () => {
  it('su validación coincide con la del backend y la fusión no sobrescribe', async () => {
    // @ts-expect-error el script .mjs no trae declaraciones de tipos
    const script: any = await import('../../scripts/episode-metadata.mjs');
    const samples = [{ title: ' A ', description: 'x', airDate: '2024-04-13', titleOrigin: 'latam' }, { title: 'Episodio 3' }, { airDate: '2024-02-31', title: 'B' }, null, { title: 5 }];
    for (const s of samples) expect(script.sanitizeEpisode(s)).toEqual(sanitizeEpisode(s));
    const onDisk = new Map([['S01E01', 'Season 01/S01E01.mp4'], ['S01E02', 'Season 01/S01E02.mp4']]);
    const { merged, stats } = script.mergeDraft(
      { S01E01: { title: 'Original' } },
      { S01E01: { title: 'Otro', description: 'Nueva sinopsis' }, S01E02: { title: 'Dos' }, S09E09: { title: 'No existe' }, malo: { title: 'x' } },
      onDisk,
    );
    expect(merged.S01E01).toEqual({ title: 'Original', description: 'Nueva sinopsis' }); // no pisa el título válido
    expect(merged.S01E02).toEqual({ title: 'Dos' });
    expect(stats).toMatchObject({ added: 1, completed: 1, kept: 1, unknownKey: ['S09E09'], invalid: ['malo'] });
    expect(script.mergeDraft({ S01E01: { title: 'Original' } }, { S01E01: { title: 'Otro' } }, onDisk, { force: true }).merged.S01E01.title).toBe('Otro');
  });
});
