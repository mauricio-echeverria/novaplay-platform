import { describe, expect, it } from 'vitest';
import { getFormat } from '../src/library/formats.js';
import { parseFileName, parseSeasonFolder } from '../src/library/parser.js';

describe('parseFileName', () => {
  it('reconoce SxxExx', () => {
    expect(parseFileName('S01E01.mp4')).toEqual({ season: 1, episode: 1, title: '' });
    expect(parseFileName('s02e10.mkv')).toMatchObject({ season: 2, episode: 10 });
  });
  it('extrae el título tras el código y limpia etiquetas de calidad', () => {
    expect(parseFileName('Breaking.Bad.S01E02.Cat.in.the.Bag.1080p.WEB-DL.x264.mkv').title).toBe('Cat in the Bag');
    expect(parseFileName('Dark - S01E03 - Pasado y presente.mp4').title).toBe('Pasado y presente');
  });
  it('reconoce 1x05 y "Episodio 7"', () => {
    expect(parseFileName('1x05.mp4')).toMatchObject({ season: 1, episode: 5 });
    expect(parseFileName('Episodio 7 - Final.mp4')).toMatchObject({ episode: 7, title: 'Final' });
  });
  it('reconoce números iniciales', () => {
    expect(parseFileName('03 - El regreso.mp4')).toMatchObject({ episode: 3, title: 'El regreso' });
  });
  it('soporta acentos, espacios y caracteres especiales', () => {
    expect(parseFileName('S01E04 - ¿Qué está pasando? (Año 1).mp4').title).toBe('¿Qué está pasando?');
  });
  it('sin patrón devuelve solo título', () => {
    expect(parseFileName('Especial de Navidad.mp4')).toEqual({ title: 'Especial de Navidad' });
  });
});

describe('parseSeasonFolder', () => {
  it.each([
    ['Temporada 01', 1],
    ['Temporada 10', 10],
    ['Season 2', 2],
    ['S03', 3],
    ['Especiales', 0],
  ])('%s -> %s', (name, n) => expect(parseSeasonFolder(name)).toBe(n));
  it('ignora carpetas que no son temporadas', () => {
    expect(parseSeasonFolder('Extras')).toBeUndefined();
    expect(parseSeasonFolder('Subs')).toBeUndefined();
  });
});

describe('getFormat', () => {
  it('distingue detectado vs compatible', () => {
    expect(getFormat('a.MP4')).toMatchObject({ playable: true, mimeType: 'video/mp4' });
    expect(getFormat('a.webm')?.playable).toBe(true);
    expect(getFormat('a.mkv')).toMatchObject({ playable: false, mimeType: 'video/x-matroska' });
    expect(getFormat('a.avi')?.playable).toBe(false);
  });
  it('ignora lo que no es vídeo', () => {
    expect(getFormat('poster.jpg')).toBeNull();
    expect(getFormat('subs.srt')).toBeNull();
  });
});

describe('títulos con corchetes', () => {
  it('conserva un [Not] dentro del título y quita etiquetas de release al borde', () => {
    expect(parseFileName('S00E02 - Evangelion 1.0 - You Are [Not] Alone.mp4').title).toBe('Evangelion 1.0 - You Are [Not] Alone');
    expect(parseFileName('S01E01 - [Grupo] Título (1080p).mp4').title).toBe('Título');
  });
});
