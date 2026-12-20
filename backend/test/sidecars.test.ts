import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SIDECAR_BASE_INDEX, cleanSrt, decodeSubtitle, placeNotes, findSidecars } from '../src/playback/sidecars.js';

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await fs.rm(dirs.pop()!, { recursive: true, force: true });
});

describe('subtítulos externos', () => {
  it('encuentra S01E01.srt y S01E01.en.srt junto al vídeo, con índices ≥ 1000, y no confunde otros episodios', async () => {
    const d = await fs.mkdtemp(path.join(os.tmpdir(), 'np-sub-'));
    dirs.push(d);
    for (const f of ['S01E01.mkv', 'S01E01.srt', 'S01E01.en.srt', 'S01E02.srt', 'S01E011.srt', '.hidden.srt', 'S01E01.txt']) await fs.writeFile(path.join(d, f), 'x');
    const s = await findSidecars(path.join(d, 'S01E01.mkv'));
    expect(s.map((x) => path.basename(x.file))).toEqual(['S01E01.en.srt', 'S01E01.srt']);
    expect(s.map((x) => x.index)).toEqual([SIDECAR_BASE_INDEX, SIDECAR_BASE_INDEX + 1]);
    expect(s[0]!.language).toBe('eng');
    expect(s.every((x) => x.textual)).toBe(true);
  });
  it('decodifica UTF-8 y Latin-1 (acentos y ñ) y quita el BOM', () => {
    expect(decodeSubtitle(Buffer.from('﻿Año mágico', 'utf8'))).toBe('Año mágico');
    expect(decodeSubtitle(Buffer.from('A\xf1o m\xe1gico', 'latin1'))).toBe('Año mágico');
  });
  it('una carpeta inexistente no falla', async () => {
    expect(await findSidecars('/no/existe/S01E01.mkv')).toEqual([]);
  });
  it('cleanSrt elimina dibujos vectoriales ASS y etiquetas, y renumera', () => {
    const src = '1\r\n00:00:01,000 --> 00:00:02,000\r\nm 0 0 l 730 0 730 57 0 57\r\n\r\n2\r\n00:00:01,000 --> 00:00:02,000\r\n{\\an8}Hola\r\n\r\n3\r\n00:00:03,000 --> 00:00:04,000\r\nm 0 0 l 5 5\r\n\r\n4\r\n00:00:05,000 --> 00:00:06,000\r\nAdiós\r\nmundo\r\n';
    expect(cleanSrt(src)).toBe('1\n00:00:01,000 --> 00:00:02,000\nHola\n\n2\n00:00:05,000 --> 00:00:06,000\nAdiós\nmundo\n');
  });
  it('une diálogos simultáneos y coloca las notas del traductor arriba', () => {
    const c = cleanSrt('1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:02,000\nB\n\n3\n00:00:01,000 --> 00:00:02,000\nNota: algo\n');
    expect(c).toBe('1\n00:00:01,000 --> 00:00:02,000\nA\nB\n\n2\n00:00:01,000 --> 00:00:02,000\nNota: algo\n');
    expect(placeNotes('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nNota: x\n\n00:00:03.000 --> 00:00:04.000\nHola\n')).toContain('00:00:02.000 line:6%');
  });
});
