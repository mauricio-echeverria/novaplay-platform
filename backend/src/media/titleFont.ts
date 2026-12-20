import fs from 'node:fs';
import path from 'node:path';
import opentype, { type Font } from 'opentype.js';

const FONT_FILE = path.resolve(import.meta.dirname, '..', '..', 'assets', 'fonts', 'bebas-neue-latin-400-normal.woff');
let cached: Font | null | undefined;

/** Bebas Neue (OFL) incluida en el repositorio. null si no se pudo cargar. */
function getTitleFont(): Font | null {
  if (cached === undefined) {
    try {
      const buf = fs.readFileSync(FONT_FILE);
      cached = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    } catch {
      cached = null;
    }
  }
  return cached;
}

export interface TitleLayout {
  lines: string[];
  fontSize: number;
}

// kerning desactivado: la tabla GPOS de esta fuente produce NaN en opentype.js (p. ej. "HORI") y corta el trazado.
const TRACKING = 0.02; // em

/** Mide con la métrica real de la fuente; si no hay fuente, aproxima (Bebas ≈ 0.4 em por carácter). */
function measure(text: string, fontSize: number): number {
  const f = getTitleFont();
  return f ? f.getAdvanceWidth(text, fontSize, { letterSpacing: TRACKING, kerning: false }) : text.length * fontSize * 0.42;
}

function wrap(text: string, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const candidate = cur ? `${cur} ${word}` : word;
    if (cur && measure(candidate, fontSize) > maxWidth) {
      lines.push(cur);
      cur = word;
    } else cur = candidate;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Reparte el título en ≤ maxLines líneas con el mayor tamaño posible que quepa. */
export function fitTitle(title: string, maxWidth: number, opts: { maxSize: number; minSize: number; maxLines: number }): TitleLayout {
  const text = title.trim().toUpperCase().replace(/\s+/g, ' ') || 'SIN TÍTULO';
  for (let size = opts.maxSize; size >= opts.minSize; size -= 4) {
    const lines = wrap(text, size, maxWidth);
    if (lines.length <= opts.maxLines && lines.every((l) => measure(l, size) <= maxWidth)) return { lines, fontSize: size };
  }
  // No cabe ni al mínimo: se recorta con elipsis en la última línea permitida.
  const lines = wrap(text, opts.minSize, maxWidth).slice(0, opts.maxLines);
  let last = lines[lines.length - 1] ?? '';
  while (last.length > 1 && measure(`${last}…`, opts.minSize) > maxWidth) last = last.slice(0, -1);
  lines[lines.length - 1] = `${last.trimEnd()}…`;
  return { lines, fontSize: opts.minSize };
}

const num = (v: number) => String(Math.round(v * 10) / 10);

/**
 * Contorno vectorial (atributo `d` de un <path>) del texto; null si no hay fuente cargada o el trazado es inválido.
 * Se serializa a mano: `Path.toPathData` de opentype.js emite NaN en algunas combinaciones de glifos.
 */
export function textPath(text: string, x: number, baselineY: number, fontSize: number): string | null {
  const f = getTitleFont();
  if (!f) return null;
  const { commands } = f.getPath(text, x, baselineY, fontSize, { letterSpacing: TRACKING, kerning: false });
  const parts: string[] = [];
  for (const c of commands) {
    const n = (...v: Array<number | undefined>) => v.map((k) => num(k ?? Number.NaN)).join(' ');
    if (c.type === 'M' || c.type === 'L') parts.push(`${c.type}${n(c.x, c.y)}`);
    else if (c.type === 'Q') parts.push(`Q${n(c.x1, c.y1, c.x, c.y)}`);
    else if (c.type === 'C') parts.push(`C${n(c.x1, c.y1, c.x2, c.y2, c.x, c.y)}`);
    else if (c.type === 'Z') parts.push('Z');
  }
  const d = parts.join('');
  return d && !/NaN/.test(d) ? d : null;
}
