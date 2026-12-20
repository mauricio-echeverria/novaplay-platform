import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { fitTitle, textPath } from '../../media/titleFont.js';
import { GENERATOR_VERSION, type GeneratedStore } from './GeneratedStore.js';

const WIDTH = 600;
const HEIGHT = 900;

// Misma familia de paletas oscuras que el frontend; el nombre elige una de forma estable.
const PALETTES: Array<[string, string]> = [
  ['#3a0b12', '#0c0c10'], ['#1b1033', '#0c0c10'], ['#0b2433', '#0c0c10'], ['#2d1608', '#0c0c10'],
  ['#12301f', '#0c0c10'], ['#33102a', '#0c0c10'], ['#2a2a12', '#0c0c10'], ['#1a1f3a', '#0c0c10'],
];

const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

const svgHash = (name: string) =>
  createHash('sha1').update(`${GENERATOR_VERSION}\u0000${name.normalize('NFC')}`).digest('hex').slice(0, 8);

/** Poster SVG tipográfico (último recurso). Título en contornos vectoriales: sin fuentes incrustadas. */
export function renderPosterSvg(name: string): string {
  const hash = createHash('sha1').update(name.normalize('NFC')).digest();
  const [from, to] = PALETTES[hash[0]! % PALETTES.length]!;
  const initial = escapeXml(name.trim().charAt(0).toUpperCase() || '?');
  const { lines, fontSize } = fitTitle(name || 'Sin título', WIDTH - 120, { maxSize: 132, minSize: 56, maxLines: 5 });
  const lineHeight = Math.round(fontSize * 0.98);
  const firstY = 790 - (lines.length - 1) * lineHeight;
  const paths = lines.map((l, i) => textPath(l, 60, firstY + i * lineHeight, fontSize));
  const title = paths.every((d) => d !== null)
    ? `<g fill="#fff">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`
    : `<text x="60" y="${firstY}" font-family="Impact,'Arial Narrow',sans-serif" font-size="${fontSize}" fill="#fff">${escapeXml(lines.join(' '))}</text>`;
  const wordmark = textPath('NOVAPLAY', 104, 88, 28);
  const initialPath = textPath(initial, -30, 760, 760);

  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- hf-poster ${svgHash(name)} -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-label="${escapeXml(name)}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0.55" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="0.85" stop-color="${to}"/></linearGradient>
<radialGradient id="glow" cx="0.85" cy="0.08" r="0.75"><stop offset="0" stop-color="#7C3AED" stop-opacity=".38"/><stop offset="1" stop-color="#7C3AED" stop-opacity="0"/></radialGradient>
<linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".75"/></linearGradient>
</defs>
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow)"/>
${initialPath ? `<path d="${initialPath}" fill="#fff" fill-opacity=".06"/>` : ''}
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#shade)"/>
<g transform="translate(60 62)"><path d="M16 0c.7 7 5 11.3 12 12-7 .7-11.3 5-12 12-.7-7-5-11.3-12-12 7-.7 11.3-5 12-12z" fill="#A78BFA" transform="translate(0 3)"/><path d="M12 9.5v6l5-3z" fill="#fff" transform="translate(0 3)"/></g>
${wordmark ? `<path d="${wordmark}" fill="#fff" fill-opacity=".55" transform="translate(0 -6)"/>` : ''}
<rect x="60" y="${firstY - fontSize - 8}" width="56" height="5" rx="2" fill="#7C3AED"/>
${title}
</svg>
`;
}

export interface GeneratedPosterRef {
  path: string;
  version: string;
}

/** Genera el poster SVG de respaldo en data/generated-artwork/<id>/poster.svg (solo si falta o cambió el nombre). */
export class GeneratedArtworkService {
  constructor(private readonly store: GeneratedStore) {}

  async ensureSvg(seriesId: string, name: string): Promise<GeneratedPosterRef> {
    const file = this.store.file(seriesId, 'poster.svg');
    const hash = svgHash(name);
    if (await this.store.exists(file)) {
      try {
        const h = await fs.open(file, 'r');
        const buf = Buffer.alloc(160);
        await h.read(buf, 0, 160, 0);
        await h.close();
        if (buf.toString('utf8').includes(`hf-poster ${hash}`)) return { path: file, version: `g${hash}` };
      } catch {
        /* se regenera */
      }
    }
    await this.store.writeAtomic(file, renderPosterSvg(name));
    return { path: file, version: `g${hash}` };
  }
}
