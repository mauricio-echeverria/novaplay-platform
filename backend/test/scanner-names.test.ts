import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createArtworkService } from '../src/library/artwork/ArtworkService.js';
import { LocalMetadataProvider } from '../src/library/metadata/local.js';
import { parseTrailingNumber, seasonFromRomanFolder } from '../src/library/parser.js';
import { scanLibrary } from '../src/library/scanner.js';
import { makeTempLibrary } from './helpers.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function scanFiles(files: Record<string, string>) {
  const l = await makeTempLibrary(files);
  cleanups.push(l.cleanup);
  return scanLibrary(l.mediaRoot, new LocalMetadataProvider(), createArtworkService(path.join(l.root, 'data', 'generated-artwork')));
}
const codes = (s: { episodes: Array<{ season: number; number: number }> }) => s.episodes.map((e) => `S${e.season}E${e.number}`);

describe('nombres con número final', () => {
  it('parseTrailingNumber', () => {
    expect(parseTrailingNumber('Sword Art Online 6.mp4')).toMatchObject({ prefix: 'Sword Art Online', episode: 6 });
    expect(parseTrailingNumber('Sword Art Online II 1.mp4')).toMatchObject({ episode: 1, season: 2 });
    expect(parseTrailingNumber('Rosario   Vampire Capu 07 [IR].mp4')).toMatchObject({ prefix: 'Rosario Vampire Capu', episode: 7 });
    expect(parseTrailingNumber('Dr. Stone - New World (S3 Parte 2) - 01 [BD][DUAL][Animelv.net].mkv')).toMatchObject({ episode: 1, part: { season: 3, part: 2 } });
    expect(parseTrailingNumber('Nogamv3.mp4')).toBeUndefined();
    expect(seasonFromRomanFolder('Rosario+Vampire II')).toBe(2);
    expect(seasonFromRomanFolder('Rosario+Vampire')).toBeUndefined();
  });

  it('SAO: «Sword Art Online 6» y «… II 1» se reconocen sin avisos de numeración', async () => {
    const [s] = await scanFiles({ 'Sword Art Online/Sword Art Online 6.mp4': 'x', 'Sword Art Online/Sword Art Online II 1.mp4': 'x', 'Sword Art Online/Sword Art Online 7.mp4': 'x' });
    expect(codes(s!).sort()).toEqual(['S1E6', 'S1E7', 'S2E1']);
    expect(s!.issues).toEqual([]);
  });

  it('Kokoro: 09 y 9 son el mismo episodio; la elección es determinista (ni el tamaño ni el orden de lectura deciden)', async () => {
    const files = {
      'Kokoro Connect/Season 01/S01E08.mp4': 'x',
      'Kokoro Connect/Season 01/S01E10.mp4': 'x',
      'Kokoro Connect/Kokoro Connect 09.mp4': 'xx',
      'Kokoro Connect/Kokoro Connect 9.mp4': 'xxxxxxxx', // más grande, pero no gana por eso
    };
    const [s] = await scanFiles(files);
    expect(codes(s!)).toEqual(['S1E8', 'S1E9', 'S1E10']);
    expect(s!.episodes.find((e) => e.number === 9)!.fileName).toBe('Kokoro Connect 09.mp4');
    expect(s!.issues.map((i) => i.kind)).toEqual(['duplicate-episode']);
  });

  it('versión aprobada (preferredFile) y nombre normalizado mandan sobre cualquier otra regla', async () => {
    const [s] = await scanFiles({
      'Serie/S01E01.mp4': 'x',
      'Serie/Serie 01.mp4': 'xxxx',
      'Serie/episodes.json': JSON.stringify({ episodes: { S01E01: { preferredFile: 'Serie 01.mp4' } } }),
    });
    expect(s!.episodes[0]!.fileName).toBe('Serie 01.mp4');
    const [n] = await scanFiles({ 'Serie/S01E01.mp4': 'x', 'Serie/Serie 01.mp4': 'xxxx' });
    expect(n!.episodes[0]!.fileName).toBe('S01E01.mp4');
  });

  it('Rosario+Vampire II: carpeta con numeral romano = temporada 2; la copia alterna no pisa al episodio estándar', async () => {
    const [s] = await scanFiles({
      'Rosario + Vampire/Season 02/S02E07.mkv': 'x',
      'Rosario + Vampire/Rosario+Vampire II/Rosario   Vampire Capu 07 [IR].mp4': 'xxxxxxxxxxxx',
    });
    expect(codes(s!)).toEqual(['S2E7']);
    expect(s!.episodes[0]!.fileName).toBe('S02E07.mkv');
    expect(s!.issues[0]!.kind).toBe('duplicate-episode');
  });

  it('Dr. Stone «(S3 Parte 2) - 01»: número relativo a la parte => pendiente de clasificar, nunca S01E25', async () => {
    const [s] = await scanFiles({
      'Dr Stone/Season 01/S01E01.mkv': 'x',
      'Dr Stone/[TK] Dr. Stone - New World (S3 Parte 2) - 01 [BD].mkv': 'x',
      'Dr Stone/[TK] Dr. Stone - New World (S3 Parte 2) - 02 [BD].mkv': 'x',
    });
    expect(codes(s!)).toEqual(['S0E1', 'S0E2', 'S1E1']);
    expect(s!.issues.every((i) => i.kind === 'pending-classification')).toBe(true);
  });

  it('archivo sin pista alguna («Nogamv3») queda pendiente en Especiales, sin ensuciar la temporada 1', async () => {
    const [s] = await scanFiles({ 'No Game, No Life/Season 01/S01E12.mkv': 'x', 'No Game, No Life/Nogamv3.mp4': 'x' });
    expect(codes(s!)).toEqual(['S0E1', 'S1E12']);
    expect(s!.issues[0]!.kind).toBe('pending-classification');
  });

  it('un archivo sin número dentro de una carpeta de temporada conserva el comportamiento anterior', async () => {
    const [s] = await scanFiles({ 'X/Season 02/S02E01.mkv': 'x', 'X/Season 02/extra.mkv': 'x' });
    expect(codes(s!)).toEqual(['S2E1', 'S2E2']);
    expect(s!.issues[0]!.kind).toBe('no-episode-number');
  });
});
