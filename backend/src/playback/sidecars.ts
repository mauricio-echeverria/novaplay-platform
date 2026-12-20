import fs from 'node:fs/promises';
import path from 'node:path';
import type { PlaybackTrack } from '../contracts/playback.js';

/** Los subtítulos externos usan índices a partir de 1000 para no chocar con los flujos del contenedor. */
export const SIDECAR_BASE_INDEX = 1000;
const SIDECAR_EXT = new Set(['.srt', '.vtt']);
const LANG: Record<string, string> = { es: 'spa', spa: 'spa', esp: 'spa', en: 'eng', eng: 'eng', pt: 'por', por: 'por', ja: 'jpn', jpn: 'jpn', fr: 'fre', fre: 'fre', fra: 'fre', de: 'ger', ger: 'ger', deu: 'ger', it: 'ita', ita: 'ita' };

export interface Sidecar extends PlaybackTrack {
  file: string;
}

/**
 * Subtítulos junto al vídeo: `S01E01.srt` o `S01E01.<idioma>.srt` (mismo nombre base). Solo lectura de la carpeta; no toca nada.
 * Sin idioma en el nombre se asume español de forma NEUTRA (language null): el título muestra el nombre del archivo.
 */
export async function findSidecars(videoPath: string): Promise<Sidecar[]> {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: Sidecar[] = [];
  for (const name of names.sort()) {
    const ext = path.extname(name).toLowerCase();
    if (!SIDECAR_EXT.has(ext) || name.startsWith('.')) continue;
    const stem = name.slice(0, -ext.length);
    if (stem !== base && !stem.startsWith(`${base}.`)) continue;
    const tag = stem === base ? '' : stem.slice(base.length + 1).toLowerCase();
    const language = tag ? (LANG[tag] ?? tag) : null;
    out.push({ index: SIDECAR_BASE_INDEX + out.length, codec: ext.slice(1), language, title: language ? null : 'Externos', channels: null, isDefault: false, textual: true, file: path.join(dir, name) });
  }
  return out;
}

/** Decodifica un .srt/.vtt: UTF-8 si es válido; si no, Windows-1252/Latin-1 (habitual en subtítulos en español antiguos). */
export function decodeSubtitle(buf: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('windows-1252').decode(buf);
  }
  return text.replace(/^﻿/, '');
}

const DRAWING = /^\s*m\s+-?[\d.]+\s+-?[\d.]+(\s+[lbcsnp]\s+(-?[\d.]+\s*)+)*\s*$/i;

/**
 * Limpia un .srt convertido desde ASS: elimina etiquetas `{\...}` y los cues que son solo comandos de dibujo vectorial
 * (p. ej. `m 0 0 l 730 0 730 57 0 57`), y renumera. No modifica el archivo original.
 */
export function cleanSrt(text: string): string {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const out: { time: string; body: string[] }[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l, i, a) => !(i === 0 && l.trim() === '' && a.length > 1));
    const t = lines.findIndex((l) => l.includes('-->'));
    if (t < 0) continue;
    const body = lines
      .slice(t + 1)
      .map((l) => l.replace(/\{[^}]*\}/g, '').trim())
      .filter((l) => l && !DRAWING.test(l));
    if (body.length === 0) continue;
    const time = lines[t]!.trim();
    const prev = out[out.length - 1];
    // Cues simultáneos de diálogo se unen en uno solo (evita bloques apilados); las notas del traductor quedan aparte.
    if (prev && prev.time === time && !NOTE.test(body[0]!) && !NOTE.test(prev.body[0]!)) prev.body.push(...body);
    else out.push({ time, body });
  }
  return out.map((c, i) => `${i + 1}\n${c.time}\n${c.body.join('\n')}`).join('\n\n') + '\n';
}

const NOTE = /^\s*(\(?\s*)?(nota|n\.\s?del\s?t|nt|tn)\b\s*[:.)]/i;

/** WebVTT: las notas del traductor se colocan arriba de la pantalla para no tapar el diálogo ni los controles. */
export function placeNotes(vtt: string): string {
  return vtt
    .split(/\n\n/)
    .map((b) => {
      const l = b.split('\n');
      const t = l.findIndex((x) => x.includes('-->'));
      if (t < 0 || !l[t + 1] || !NOTE.test(l[t + 1]!) || /line:/.test(l[t]!)) return b;
      l[t] = `${l[t]!.trim()} line:6% align:center size:80%`;
      return l.join('\n');
    })
    .join('\n\n');
}
