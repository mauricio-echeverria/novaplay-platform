import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createArtworkService } from '../src/library/artwork/ArtworkService.js';
import { LocalMetadataProvider } from '../src/library/metadata/local.js';
import { scanLibrary } from '../src/library/scanner.js';
import { JPEG, makeApp, makeImage, makeTempLibrary } from './helpers.js';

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

describe('scanLibrary', () => {
  it('biblioteca vacía o inexistente => []', async () => {
    const l = await lib({});
    expect(await scan(l.mediaRoot)).toEqual([]);
    expect(await scan(path.join(l.root, 'no-existe'))).toEqual([]);
  });

  it('organiza series, temporadas y episodios con orden numérico', async () => {
    const l = await lib({
      'Breaking Bad/Temporada 02/S02E01.mp4': 'x',
      'Breaking Bad/Temporada 01/S01E10.mp4': 'x',
      'Breaking Bad/Temporada 01/S01E02.mp4': 'x',
      'Breaking Bad/Temporada 01/S01E01.mp4': 'x',
      'Dark/Temporada 01/S01E01.mkv': 'x',
      'Dark/leeme.txt': 'no es video',
      'Sin videos/nota.txt': 'x',
    });
    const series = await scan(l.mediaRoot);
    expect(series.map((s) => s.folderName)).toEqual(['Breaking Bad', 'Dark']); // "Sin videos" excluida
    const bb = series[0]!;
    expect(bb.episodes.map((e) => `${e.season}x${e.number}`)).toEqual(['1x1', '1x2', '1x10', '2x1']);
    expect(series[1]!.episodes[0]!.format.playable).toBe(false);
  });

  it('soporta nombres con espacios, acentos y caracteres especiales', async () => {
    const l = await lib({ 'Él & Ella (2020)/Temporada 1/S01E01 - ¿Qué pasó? ñandú.mp4': 'x' });
    const [s] = await scan(l.mediaRoot);
    expect(s!.folderName).toBe('Él & Ella (2020)');
    expect(s!.episodes[0]!.title).toBe('¿Qué pasó? ñandú');
  });

  it('IDs estables entre escaneos y NFC/NFD equivalentes', async () => {
    const nfc = 'Café'.normalize('NFC');
    const nfd = 'Café'.normalize('NFD');
    const a = await lib({ [`${nfc}/S01E01.mp4`]: 'x' });
    const b = await lib({ [`${nfd}/S01E01.mp4`]: 'x' });
    const [s1, s2, s3] = [await scan(a.mediaRoot), await scan(a.mediaRoot), await scan(b.mediaRoot)];
    expect(s1[0]!.id).toBe(s2[0]!.id);
    expect(s1[0]!.episodes[0]!.id).toBe(s2[0]!.episodes[0]!.id);
    expect(s1[0]!.id).toBe(s3[0]!.id);
  });

  it('archivos sin número ni pista de temporada quedan pendientes de clasificar en Especiales (no se inventa S01)', async () => {
    const l = await lib({ 'Serie/S01E05.mp4': 'x', 'Serie/Especial a.mp4': 'x', 'Serie/Especial b.mp4': 'x' });
    const eps = (await scan(l.mediaRoot))[0]!.episodes;
    expect(eps.map((e) => [e.season, e.number])).toEqual([[0, 1], [0, 2], [1, 5]]);
  });

  it('el código del archivo manda sobre la carpeta', async () => {
    const l = await lib({ 'Serie/Extras/S03E02.mp4': 'x' });
    const ep = (await scan(l.mediaRoot))[0]!.episodes[0]!;
    expect([ep.season, ep.number]).toEqual([3, 2]);
  });

  it('ignora archivos ocultos y recursos de macOS', async () => {
    const l = await lib({ 'Serie/S01E01.mp4': 'x', 'Serie/._S01E01.mp4': 'x', 'Serie/.DS_Store': 'x' });
    expect((await scan(l.mediaRoot))[0]!.episodes).toHaveLength(1);
  });

  it('metadata.json extendido: valida tipos y descarta lo no fiable', async () => {
    const { sanitizeMetadata } = await import('../src/library/metadata/local.js');
    expect(
      sanitizeMetadata({
        title: 'T', originalTitle: 'オリジナル', alternativeTitles: ['A', '', 3, 'B'], language: 'ja', studio: 'Estudio',
        contentRating: 'R-17+', type: 'series', status: 'finished', sources: ['https://example.org/a', 'file:///etc/passwd', 'javascript:alert(1)'],
      }),
    ).toEqual({
      title: 'T', originalTitle: 'オリジナル', alternativeTitles: ['A', 'B'], language: 'ja', studio: 'Estudio',
      contentRating: 'R-17+', type: 'series', status: 'finished', sources: ['https://example.org/a'],
    });
    // valores desconocidos o de tipo incorrecto se omiten (no se inventan)
    expect(sanitizeMetadata({ type: 'anime', status: 'quizá', studio: 5, alternativeTitles: [] })).toEqual({});
    expect(sanitizeMetadata('x')).toEqual({});
  });

  it('lee metadata.json e imágenes locales; tolera JSON inválido', async () => {
    const l = await lib({
      'Con meta/S01E01.mp4': 'x',
      'Con meta/poster.jpg': JPEG,
      'Con meta/backdrop.PNG': await makeImage(1280, 720, 'png'),
      'Con meta/metadata.json': JSON.stringify({ title: 'Título Bonito', description: 'Desc', year: 2019, genres: ['Drama', 3] }),
      'Rota/S01E01.mp4': 'x',
      'Rota/metadata.json': '{no es json',
    });
    const [con, rota] = await scan(l.mediaRoot);
    expect(con!.metadata).toMatchObject({ title: 'Título Bonito', description: 'Desc', year: 2019, genres: ['Drama'] });
    expect(con!.artwork.hasCustomPoster).toBe(true);
    expect(con!.artwork.hasCustomBackdrop).toBe(true);
    expect(rota!.metadata).toEqual({});
  });

  it('no modifica los archivos originales', async () => {
    const l = await lib({ 'Serie/S01E01.mp4': 'contenido' });
    const file = path.join(l.mediaRoot, 'Serie/S01E01.mp4');
    const before = await fs.stat(file);
    await scan(l.mediaRoot);
    const after = await fs.stat(file);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(await fs.readFile(file, 'utf8')).toBe('contenido');
  });
});

describe('LibraryService.refresh', () => {
  it('detecta archivos nuevos y eliminados sin reiniciar', async () => {
    const l = await lib({ 'Uno/S01E01.mp4': 'x' });
    const { library } = await makeApp(l.mediaRoot);
    expect(library.getStats()).toMatchObject({ seriesCount: 1, episodeCount: 1 });

    await fs.mkdir(path.join(l.mediaRoot, 'Dos/Temporada 01'), { recursive: true });
    await fs.writeFile(path.join(l.mediaRoot, 'Dos/Temporada 01/S01E01.mp4'), 'x');
    await fs.writeFile(path.join(l.mediaRoot, 'Uno/S01E02.mp4'), 'x');
    const added = await library.refresh();
    expect(added).toMatchObject({ seriesAdded: ['Dos'], episodesAdded: 2, episodesRemoved: 0 });
    expect(library.getStats()).toMatchObject({ seriesCount: 2, episodeCount: 3 });

    await fs.rm(path.join(l.mediaRoot, 'Uno'), { recursive: true });
    const removed = await library.refresh();
    expect(removed).toMatchObject({ seriesRemoved: ['Uno'], episodesRemoved: 2 });
    expect(library.getStats().seriesCount).toBe(1);
  });

  it('enlaza episodio anterior/siguiente entre temporadas', async () => {
    const l = await lib({ 'S/Temporada 1/S01E01.mp4': 'x', 'S/Temporada 2/S02E01.mp4': 'x' });
    const { library } = await makeApp(l.mediaRoot);
    const s = library.getSeries(library.listSeries()[0]!.id)!;
    const [a, b] = s.seasons.flatMap((x) => x.episodes);
    expect(a!.previousEpisodeId).toBeNull();
    expect(a!.nextEpisodeId).toBe(b!.id);
    expect(b!.nextEpisodeId).toBeNull();
  });
});
