import sharp from 'sharp';
import { ProcessError, run, type MediaTools } from './tools.js';

/** Extrae UN fotograma (JPEG) del instante dado. -ss antes de -i = búsqueda rápida por keyframe. */
export async function extractFrame(tools: MediaTools, file: string, seconds: number, width: number, timeoutMs = 30_000): Promise<Buffer> {
  const out = await run(
    tools.ffmpeg,
    [
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-ss', Math.max(0, seconds).toFixed(3),
      '-i', file,
      '-frames:v', '1', '-an', '-sn',
      '-vf', `scale='min(${width},iw)':-2:flags=lanczos`,
      '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '2', '-',
    ],
    { timeoutMs, maxBuffer: 16 * 1024 * 1024 },
  );
  if (out.length === 0) throw new ProcessError('ffmpeg no devolvió ningún fotograma');
  return out;
}

export interface FrameStats {
  mean: number; // brillo medio 0–255
  stdev: number; // contraste
  detail: number; // energía de bordes (laplaciano)
  leftDetail: number;
  rightDetail: number;
  /** Brillo medio del 40 % izquierdo: ahí van el título y los botones del hero. */
  leftMean: number;
  /** Fracción de píxeles en zonas planas (color liso): dibujo limpio sí, texturas/ruido (grava, grano) no. */
  flatRatio: number;
}

const ANALYSIS_WIDTH = 320;

/** Analiza un fotograma en escala de grises reducida (barato: ~57k píxeles). */
export async function analyzeFrame(frame: Buffer): Promise<FrameStats> {
  const { data, info } = await sharp(frame).resize({ width: ANALYSIS_WIDTH }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!;
    sum += v;
    sumSq += v * v;
  }
  const n = data.length || 1;
  const mean = sum / n;
  const stdev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));

  let total = 0;
  let left = 0;
  let right = 0;
  let flat = 0;
  let leftSum = 0;
  let leftN = 0;
  let cl = 0;
  let cr = 0;
  const at = (x: number, y: number) => data[y * w + x]!;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const lap = Math.abs(4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1));
      total += lap;
      if (lap < 6) flat++;
      if (x < w * 0.4) {
        leftSum += at(x, y);
        leftN++;
      }
      if (x < w / 2) {
        left += lap;
        cl++;
      } else {
        right += lap;
        cr++;
      }
    }
  }
  const count = Math.max(1, cl + cr);
  return { mean, stdev, detail: total / count, leftDetail: left / Math.max(1, cl), rightDetail: right / Math.max(1, cr), leftMean: leftSum / Math.max(1, leftN), flatRatio: flat / count };
}

/** Descarta fotogramas casi negros/blancos o sin contraste (transiciones, créditos, fundidos). */
export const isUsable = (s: FrameStats) => s.mean >= 28 && s.mean <= 225 && s.stdev >= 22;

/** Dibujo limpio y con contraste; el detalle se acota para que el ruido o las texturas no ganen por "tener más". */
const posterScore = (s: FrameStats) => Math.min(s.detail, 22) + s.stdev * 0.3 + Math.min(s.flatRatio, 0.92) * 45;
/** Prefiere fotogramas con más información a la derecha (el texto del hero va a la izquierda). */
const backdropScore = (s: FrameStats) => {
  const asymmetry = s.rightDetail - s.leftDetail; // sujeto a la derecha, aire a la izquierda
  const exposure = s.mean < 70 ? (s.mean - 70) * 0.4 : s.mean > 165 ? (165 - s.mean) * 0.4 : 0; // evita noche cerrada y blancos quemados
  const leftGlare = s.leftMean > 110 ? (110 - s.leftMean) * 0.8 : 0; // un lado izquierdo muy claro no deja leer el título
  return posterScore(s) * 0.6 + Math.min(s.rightDetail, 25) * 0.3 + Math.max(-12, Math.min(12, asymmetry)) * 1.2 - Math.min(s.leftDetail, 25) * 0.2 + exposure + leftGlare;
};
