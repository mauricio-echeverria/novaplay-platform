import sharp from 'sharp';
import { fitTitle, textPath } from '../../media/titleFont.js';
import { applyCrop, type Crop } from './smart.js';

const POSTER_SIZE = { width: 1000, height: 1500 } as const;
const BACKDROP_SIZE = { width: 1920, height: 1080 } as const;
const JPEG_OPTS = { quality: 86, mozjpeg: true } as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Capa SVG (degradados + título en contornos vectoriales: no depende de fuentes del sistema). */
function posterOverlay(title: string, subtitle?: string): Buffer {
  const { width: W, height: H } = POSTER_SIZE;
  const marginX = 76;
  const { lines, fontSize } = fitTitle(title, W - marginX * 2, { maxSize: 200, minSize: 92, maxLines: 4 });
  const lineHeight = Math.round(fontSize * 0.95);
  const bottom = H - 118;
  const firstBaseline = bottom - (lines.length - 1) * lineHeight;

  const paths = lines
    .map((l, i) => textPath(l, marginX, firstBaseline + i * lineHeight, fontSize))
    .filter((d): d is string => d !== null);
  const titleSvg = paths.length
    ? `<g transform="translate(0 5)" fill="#000" opacity=".4" filter="url(#blur)">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>
       <g fill="#fff">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`
    : `<text x="${marginX}" y="${firstBaseline}" font-family="Impact, Arial Narrow, sans-serif" font-size="${fontSize}" fill="#fff">${esc(lines.join(' '))}</text>`;

  const sub = subtitle ? textPath(subtitle.toUpperCase(), marginX, firstBaseline - fontSize - 34, 54) : null;
  const subSvg = sub ? `<path d="${sub}" fill="#A78BFA"/>` : '';
  const barY = firstBaseline - fontSize - (subtitle ? 104 : 52);

  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<linearGradient id="bottom" x1="0" y1="0" x2="0" y2="1"><stop offset=".38" stop-color="#060608" stop-opacity="0"/><stop offset=".72" stop-color="#060608" stop-opacity=".78"/><stop offset="1" stop-color="#060608" stop-opacity=".97"/></linearGradient>
<linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".45"/><stop offset=".16" stop-color="#000" stop-opacity="0"/></linearGradient>
<radialGradient id="tint" cx=".85" cy=".05" r=".8"><stop offset="0" stop-color="#7C3AED" stop-opacity=".26"/><stop offset="1" stop-color="#7C3AED" stop-opacity="0"/></radialGradient>
<filter id="blur" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#tint)"/>
<rect width="${W}" height="${H}" fill="url(#top)"/>
<rect width="${W}" height="${H}" fill="url(#bottom)"/>
<rect x="${marginX}" y="${barY}" width="84" height="8" rx="4" fill="#7C3AED"/>
${subSvg}
${titleSvg}
</svg>`);
}

/** Franjas del fotograma que se descartan: abajo, subtítulos incrustados; arriba, marcas de agua de la fuente. */
const SUBTITLE_BAND = 0.17;
const WATERMARK_BAND = 0.09;

/** Recorta las franjas inferior y superior para que subtítulos y marcas de agua "quemados" no aparezcan en la carátula. */
async function withoutSubtitleBand(frame: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(frame).metadata();
  if (!width || !height) return frame;
  const top = Math.round(height * WATERMARK_BAND);
  return sharp(frame).extract({ left: 0, top, width, height: Math.round(height * (1 - SUBTITLE_BAND)) - top }).toBuffer();
}

/** El recorte 2:3 que acabará siendo el poster (sin degradados ni título), para juzgar la composición real. */
/**
 * Poster 1000×1500 (2:3) a partir de un fotograma real: recorte por saliencia (sharp "attention"),
 * sin deformar, degradados cinematográficos y título en Bebas Neue. Sin bordes, QR ni textos promocionales.
 */
export async function composePoster(frame: Buffer, title: string, subtitle?: string, crop?: Crop): Promise<Buffer> {
  return overlayPoster(await posterBase(frame, crop, 'png'), title, subtitle); // PNG intermedio: una sola compresión JPEG
}

/** Capa gráfica (degradados + barra violeta NovaPlay + título) sobre una base 1000×1500 ya recortada. */
export async function overlayPoster(base: Buffer, title: string, subtitle?: string): Promise<Buffer> {
  return sharp(base).composite([{ input: posterOverlay(title, subtitle) }]).jpeg(JPEG_OPTS).toBuffer();
}

/** Recorte 1000×1500 sin texto ni degradados: se guarda aparte (poster-base.jpg) para recomponer sin reelegir fotograma. */
export async function posterBase(frame: Buffer, crop?: Crop, format: 'jpeg' | 'png' = 'jpeg'): Promise<Buffer> {
  // Con `crop` (elegido por el motor de recorte inteligente) se respeta esa ventana; sin ella, recorte por saliencia de sharp.
  const source = crop ? await applyCrop(frame, crop) : await withoutSubtitleBand(frame);
  const base = await sharp(source)
    .resize(POSTER_SIZE.width, POSTER_SIZE.height, { fit: 'cover', position: crop ? 'centre' : sharp.strategy.attention, kernel: 'lanczos3' })
    .modulate({ saturation: 1.08 })
    .sharpen({ sigma: 0.8 })
    .png({ compressionLevel: 1 })
    .toBuffer();
  return format === 'png' ? base : sharp(base).jpeg({ quality: 95, mozjpeg: true }).toBuffer();
}

/** Backdrop 1920×1080 (16:9). Sin degradados: la interfaz los aplica (así sirve para hero y detalle). */
export async function composeBackdrop(frame: Buffer, crop?: Crop): Promise<Buffer> {
  return sharp(crop ? await applyCrop(frame, crop) : await withoutSubtitleBand(frame))
    .resize(BACKDROP_SIZE.width, BACKDROP_SIZE.height, { fit: 'cover', position: 'centre', kernel: 'lanczos3' })
    .sharpen({ sigma: 0.7 })
    .jpeg(JPEG_OPTS)
    .toBuffer();
}
