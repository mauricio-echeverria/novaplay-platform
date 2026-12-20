import sharp from 'sharp';
import { extractFrame } from '../../media/frames.js';
import type { MediaTools } from '../../media/tools.js';

/**
 * Motor de selección y recorte de carátulas (local, sin IA externa ni modelos).
 *
 * Detección de rostros/personajes: no se incorpora OpenCV ni un modelo. Los detectores de rostro humano rinden mal en
 * animación y un modelo específico (p. ej. lbpcascade_animeface) exige OpenCV (~90 MB de binarios nativos); aquí se
 * estima el "sujeto" con un mapa de saliencia (densidad de bordes + saturación de color) y se EVITAN los cortes: un
 * recorte nunca pasa por zonas de alta saliencia. Es una heurística: no garantiza que un personaje concreto aparezca.
 */

const GRID_W = 32;
const GRID_H = 18;
/** Franjas del fotograma que la composición final descarta (subtítulos incrustados abajo, marcas de agua arriba). */
const BAND_TOP = 0.09;
const BAND_BOTTOM = 0.17;

export interface Crop {
  /** Fracciones (0–1) del fotograma original. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SmartStats {
  mean: number;
  stdev: number;
  /** Varianza del laplaciano (nitidez). */
  sharpVar: number;
  /** Detalle fino respecto al detalle medio (cae en imágenes desenfocadas o con ruido de baja frecuencia). */
  fineRatio: number;
  /** Fracción de píxeles con tono de piel (heurística YCbCr; útil en imagen real, poco fiable en animación). */
  skinFrac: number;
  /** Fracción de píxeles muy claros / muy oscuros (detecta créditos y fundidos). */
  brightFrac: number;
  darkFrac: number;
  hash: bigint;
  /** Recorte propuesto por la atención de libvips (saliencia + tonos de piel) para cada proporción objetivo. */
  attention: { poster: Crop; backdrop: Crop };
  saliency: Float32Array;
  /** Densidad de tono de piel por celda (0–1). */
  skin: Float32Array;
  hue: Float32Array;
}

export function creditsLike(s: Pick<SmartStats, 'brightFrac' | 'darkFrac'>): boolean {
  // Texto claro sobre fondo casi negro: pocos píxeles brillantes dentro de una imagen mayormente oscura.
  return s.darkFrac > 0.72 && s.brightFrac > 0.004 && s.brightFrac < 0.12;
}

const hamming = (a: bigint, b: bigint): number => {
  let x = a ^ b;
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
};

/** Recorte por "atención" de libvips sobre la zona útil (sin franjas de subtítulos/marcas de agua). */
async function attentionCrop(frame: Buffer, meta: { width: number; height: number }, aspect: number): Promise<Crop> {
  const top = Math.round(meta.height * BAND_TOP);
  const bandH = Math.round(meta.height * (1 - BAND_BOTTOM)) - top;
  const tw = 400;
  const th = Math.round(tw / aspect);
  try {
    const { info } = await sharp(frame)
      .extract({ left: 0, top, width: meta.width, height: bandH })
      .resize(tw, th, { fit: 'cover', position: sharp.strategy.attention })
      .toBuffer({ resolveWithObject: true });
    const scale = Math.max(tw / meta.width, th / bandH);
    const rw = meta.width * scale;
    const rh = bandH * scale;
    const ax = (info as { attentionX?: number }).attentionX ?? (rw - tw) / 2;
    const ay = (info as { attentionY?: number }).attentionY ?? (rh - th) / 2;
    const w = Math.min(1, tw / rw);
    const h = Math.min(1, th / rh);
    return { x: Math.max(0, Math.min(1 - w, ax / rw)), y: BAND_TOP + (Math.max(0, Math.min(1 - h, ay / rh)) * bandH) / meta.height, w, h: (h * bandH) / meta.height };
  } catch {
    const w = Math.min(1, (bandH / meta.height) * aspect * (meta.height / meta.width));
    return { x: (1 - w) / 2, y: BAND_TOP, w, h: bandH / meta.height };
  }
}

/** Análisis de un fotograma: ~60 ms por imagen. */
export async function analyzeSmart(frame: Buffer): Promise<SmartStats> {
  const base = sharp(frame);
  const meta = await base.metadata();
  const dims = { width: meta.width ?? 1280, height: meta.height ?? 720 };
  const [attPoster, attBackdrop] = await Promise.all([attentionCrop(frame, dims, 2 / 3), attentionCrop(frame, dims, 16 / 9)]);
  const [grey, small, tiny] = await Promise.all([
    base.clone().resize({ width: 320 }).greyscale().raw().toBuffer({ resolveWithObject: true }),
    base.clone().resize(GRID_W * 2, GRID_H * 2, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true }),
    base.clone().resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer(),
  ]);
  const { data: g, info } = grey;
  const w = info.width;
  const h = info.height;
  let sum = 0;
  let sq = 0;
  let bright = 0;
  let dark = 0;
  for (let i = 0; i < g.length; i++) {
    const v = g[i]!;
    sum += v;
    sq += v * v;
    if (v > 200) bright++;
    if (v < 40) dark++;
  }
  const n = g.length;
  const mean = sum / n;
  const stdev = Math.sqrt(Math.max(0, sq / n - mean * mean));
  let lapSum = 0;
  let lapSq = 0;
  let lapN = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * g[i]! - g[i - 1]! - g[i + 1]! - g[i - w]! - g[i + w]!;
      lapSum += lap;
      lapSq += lap * lap;
      lapN++;
    }
  }
  const lm = lapSum / Math.max(1, lapN);
  const sharpVar = lapSq / Math.max(1, lapN) - lm * lm;
  // Mitad de resolución: un fotograma enfocado conserva mucho más detalle fino que uno desenfocado.
  let lap2 = 0;
  let lap2n = 0;
  for (let y = 2; y < h - 2; y += 2) {
    for (let x = 2; x < w - 2; x += 2) {
      const i = y * w + x;
      const l = 4 * g[i]! - g[i - 2]! - g[i + 2]! - g[i - 2 * w]! - g[i + 2 * w]!;
      lap2 += l * l;
      lap2n++;
    }
  }
  const fineRatio = sharpVar / Math.max(1, lap2 / Math.max(1, lap2n));

  // dHash 64 bits (9×8 en gris)
  let hash = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash = (hash << 1n) | (tiny[y * 9 + x]! > tiny[y * 9 + x + 1]! ? 1n : 0n);

  // Saliencia por celda: bordes (gradiente) + saturación, sobre una imagen de 64×36 en color.
  const sw = small.info.width;
  const ch = small.info.channels;
  const px = (x: number, y: number, c: number) => small.data[(y * sw + x) * ch + c]!;
  const lum = (x: number, y: number) => 0.299 * px(x, y, 0) + 0.587 * px(x, y, 1) + 0.114 * px(x, y, 2);
  const edge = new Float32Array(GRID_W * GRID_H);
  const sat = new Float32Array(GRID_W * GRID_H);
  const skin = new Float32Array(GRID_W * GRID_H);
  const cr = new Float32Array(GRID_W * GRID_H);
  const cg = new Float32Array(GRID_W * GRID_H);
  const cb = new Float32Array(GRID_W * GRID_H);
  let skinPx = 0;
  const hue = new Float32Array(12);
  for (let y = 0; y < GRID_H * 2; y++) {
    for (let x = 0; x < GRID_W * 2; x++) {
      const gx = x + 1 < GRID_W * 2 ? Math.abs(lum(x + 1, y) - lum(x, y)) : 0;
      const gy = y + 1 < GRID_H * 2 ? Math.abs(lum(x, y + 1) - lum(x, y)) : 0;
      const r = px(x, y, 0);
      const gg = px(x, y, 1);
      const b = px(x, y, 2);
      const mx = Math.max(r, gg, b);
      const mn = Math.min(r, gg, b);
      const s = mx === 0 ? 0 : (mx - mn) / mx;
      const cell = (y >> 1) * GRID_W + (x >> 1);
      edge[cell]! += gx + gy;
      sat[cell]! += s;
      cr[cell]! += r;
      cg[cell]! += gg;
      cb[cell]! += b;
      const Cb = 128 - 0.168736 * r - 0.331264 * gg + 0.5 * b;
      const Cr = 128 + 0.5 * r - 0.418688 * gg - 0.081312 * b;
      if (Cb >= 77 && Cb <= 127 && Cr >= 133 && Cr <= 173 && lum(x, y) > 95 && s < 0.62) {
        skin[cell]! += 1;
        skinPx++;
      }
      if (s > 0.25 && mx > 50) {
        let hh = 0;
        const d = mx - mn;
        if (mx === r) hh = ((gg - b) / d + 6) % 6;
        else if (mx === gg) hh = (b - r) / d + 2;
        else hh = (r - gg) / d + 4;
        hue[Math.min(11, Math.floor(hh * 2))]! += s;
      }
    }
  }
  const norm = (a: Float32Array) => {
    let m = 0;
    for (const v of a) if (v > m) m = v;
    return m > 0 ? a.map((v) => v / m) : a;
  };
  const e = norm(edge);
  const sa = norm(sat);
  // Contraste figura-fondo: distancia de cada celda al color medio del marco (el fondo suele estar en los bordes).
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      if (y > 1 && y < GRID_H - 2 && x > 1 && x < GRID_W - 2) continue;
      const k = y * GRID_W + x;
      bgR.push(cr[k]! / 4);
      bgG.push(cg[k]! / 4);
      bgB.push(cb[k]! / 4);
    }
  }
  const med = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? 0;
  const [mr, mg, mb] = [med(bgR), med(bgG), med(bgB)];
  const fg = new Float32Array(GRID_W * GRID_H);
  for (let k = 0; k < fg.length; k++) fg[k] = Math.hypot(cr[k]! / 4 - mr, cg[k]! / 4 - mg, cb[k]! / 4 - mb);
  const f = norm(fg);
  const skinMax = Math.max(1, ...skin);
  const skinShare = skinPx / (GRID_W * GRID_H * 4);
  // La piel solo orienta si hay una cantidad "de personaje" (ni una pared beige ni nada).
  const skinW = skinShare > 0.01 && skinShare < 0.35 ? 0.22 : 0;
  const saliency = new Float32Array(GRID_W * GRID_H);
  for (let y = 0; y < GRID_H; y++) {
    const inBand = y / GRID_H < BAND_TOP || y / GRID_H >= 1 - BAND_BOTTOM;
    for (let x = 0; x < GRID_W; x++) {
      const k = y * GRID_W + x;
      saliency[k] = inBand ? 0 : (0.36 - skinW * 0.4) * e[k]! + 0.2 * sa[k]! + (0.44 - skinW * 0.6) * f[k]! + skinW * (skin[k]! / skinMax);
    }
  }
  const hs = hue.reduce((a, b) => a + b, 0) || 1;
  const skinGrid = skin.map((v) => v / skinMax);
  return { attention: { poster: attPoster, backdrop: attBackdrop }, skin: skinGrid, mean, stdev, sharpVar, fineRatio, skinFrac: skinPx / (GRID_W * GRID_H * 4), brightFrac: bright / n, darkFrac: dark / n, hash, saliency, hue: hue.map((v) => v / hs) };
}

interface CropResult {
  crop: Crop;
  /** Puntuación de selección (incluye la cercanía a la propuesta de atención). */
  score: number;
  /** Calidad de composición independiente de la cercanía: saliencia centrada, sin cortes, piel completa. */
  quality: number;
}

/**
 * Evalúa muchas ventanas de la proporción pedida dentro de la zona útil del fotograma y devuelve la mejor.
 * Premia la saliencia incluida y el centrado del sujeto; penaliza los bordes del recorte que cortan zonas
 * de alta saliencia (caras/personajes a medias). Nunca deforma: solo recorta.
 */
function bestCrop(saliency: Float32Array, frameAspect: number, aspect: number, zooms: number[] = [1, 0.88], prior?: Crop, skinGrid?: Float32Array): CropResult {
  const usableY0 = Math.ceil(BAND_TOP * GRID_H);
  const usableY1 = Math.floor((1 - BAND_BOTTOM) * GRID_H);
  const usableH = (usableY1 - usableY0) / GRID_H; // fracción de alto
  let total = 0;
  for (let y = usableY0; y < usableY1; y++) for (let x = 0; x < GRID_W; x++) total += saliency[y * GRID_W + x]!;
  total = total || 1;
  let skinTotal = 0;
  if (skinGrid) for (let y = usableY0; y < usableY1; y++) for (let x = 0; x < GRID_W; x++) skinTotal += skinGrid[y * GRID_W + x]!;
  const skinAt = (x: number, y: number) => (!skinGrid || x < 0 || x >= GRID_W || y < usableY0 || y >= usableY1 ? 0 : skinGrid[y * GRID_W + x]!);
  const cell = (x: number, y: number) => (x < 0 || x >= GRID_W || y < usableY0 || y >= usableY1 ? 0 : saliency[y * GRID_W + x]!);

  let best: CropResult = { crop: { x: 0, y: BAND_TOP, w: 1, h: usableH }, score: -1e9, quality: 0 };
  for (const z of zooms) {
    const hFrac = usableH * z;
    const wFrac = Math.min(1, (hFrac * aspect) / frameAspect);
    const wCells = Math.max(2, Math.round(wFrac * GRID_W));
    const hCells = Math.max(2, Math.round(hFrac * GRID_H));
    const yMaxSlack = usableY1 - usableY0 - hCells;
    const yPositions = yMaxSlack > 0 ? [0, Math.floor(yMaxSlack / 2), yMaxSlack] : [0];
    for (const yo of yPositions) {
      const y0 = usableY0 + yo;
      for (let x0 = 0; x0 + wCells <= GRID_W; x0++) {
        let inside = 0;
        let cx = 0;
        let centred = 0;
        const mid = x0 + wCells / 2;
        const midY = y0 + hCells / 2;
        const sx = wCells * 0.36;
        const sy = hCells * 0.7;
        for (let y = y0; y < y0 + hCells; y++) {
          for (let x = x0; x < x0 + wCells; x++) {
            const v = cell(x, y);
            inside += v;
            cx += v * (x + 0.5);
            // peso gaussiano: el sujeto debe quedar en el centro de la ventana, no repartido por los bordes
            centred += v * Math.exp(-(((x + 0.5 - mid) / sx) ** 2) / 2 - (((y + 0.5 - midY) / sy) ** 2) / 2);
          }
        }
        const mass = (inside / total) * 0.4 + (centred / total) * 1.2;
        // Cortes: columna justo fuera y dentro de cada borde lateral (si no coincide con el borde del fotograma).
        let cut = 0;
        const col = (x: number) => {
          let s = 0;
          for (let y = y0; y < y0 + hCells; y++) s += cell(x, y);
          return s / hCells;
        };
        if (x0 > 0) cut += Math.min(col(x0 - 1), col(x0));
        if (x0 + wCells < GRID_W) cut += Math.min(col(x0 + wCells - 1), col(x0 + wCells));
        const row = (y: number) => {
          let s = 0;
          for (let x = x0; x < x0 + wCells; x++) s += cell(x, y);
          return s / wCells;
        };
        if (y0 > usableY0) cut += Math.min(row(y0 - 1), row(y0));
        if (y0 + hCells < usableY1) cut += Math.min(row(y0 + hCells - 1), row(y0 + hCells));
        // Rostros/personajes con tono de piel: que quepan enteros (más piel dentro y poca cortada por los lados).
        let skinIn = 0;
        let skinCut = 0;
        if (skinTotal > 3) {
          for (let y = y0; y < y0 + hCells; y++) for (let x = x0; x < x0 + wCells; x++) skinIn += skinAt(x, y);
          for (let y = y0; y < y0 + hCells; y++) {
            if (x0 > 0) skinCut += Math.min(skinAt(x0 - 1, y), skinAt(x0, y));
            if (x0 + wCells < GRID_W) skinCut += Math.min(skinAt(x0 + wCells - 1, y), skinAt(x0 + wCells, y));
          }
        }
        const skinScore = skinTotal > 3 ? (skinIn / skinTotal) * 0.15 - (skinCut / hCells) * 0.15 : 0;
        const centroid = inside > 0 ? cx / inside / GRID_W : 0.5;
        const centre = 1 - Math.min(1, Math.abs(centroid - (x0 + wCells / 2) / GRID_W) / (wCells / GRID_W / 2));
        // La atención de libvips es el mejor indicio del sujeto: se pide que el recorte quede cerca de su propuesta.
        const prox = prior ? Math.abs(x0 / GRID_W + wCells / GRID_W / 2 - (prior.x + prior.w / 2)) : 0;
        const quality = mass * 0.6 - cut * 0.7 + centre * 0.1 - (1 - z) * 0.08 + skinScore;
        const score = quality - prox * 5;
        if (score > best.score) best = { crop: { x: x0 / GRID_W, y: y0 / GRID_H, w: wCells / GRID_W, h: hCells / GRID_H }, score, quality };
      }
    }
  }
  return best;
}

export interface SmartScores {
  overall: number;
  sharpness: number;
  contrast: number;
  exposure: number;
  composition: number;
  subject: number;
  posterCrop: Crop;
  backdropCrop: Crop;
  backdropComposition: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function scoreFrame(s: SmartStats): SmartScores {
  // nitidez: magnitud del laplaciano + detalle fino conservado (penaliza desenfoque)
  const sharpness = clamp01(0.55 * clamp01(Math.log10(1 + s.sharpVar) / 3) + 0.45 * clamp01((s.fineRatio - 0.17) / 0.17));
  const contrast = clamp01(s.stdev / 60);
  const exposure = s.mean < 85 ? clamp01(1 - (85 - s.mean) / 45) : s.mean > 185 ? clamp01(1 - (s.mean - 185) / 45) : 1;
  const poster = bestCrop(s.saliency, 16 / 9, 2 / 3, [1, 0.88], s.attention.poster, s.skin);
  const back = bestCrop(s.saliency, 16 / 9, 16 / 9, [1], s.attention.backdrop);
  const composition = clamp01(poster.quality * 1.6);
  // "Hay sujeto": tono de piel en proporción de personaje (ni nada ni una pared beige). Heurística: en animación con pieles
  // no realistas solo deja de sumar; nunca penaliza por sí sola.
  const subject = clamp01(s.skinFrac / 0.05) * (s.skinFrac > 0.45 ? 0.4 : 1);
  const overall = 0.18 * sharpness + 0.15 * contrast + 0.12 * exposure + 0.3 * composition + 0.25 * subject;
  return { overall, sharpness, contrast, exposure, composition, subject, posterCrop: poster.crop, backdropCrop: back.crop, backdropComposition: clamp01(back.quality * 1.6) };
}

export interface SmartCandidate {
  frame: Buffer;
  /** Posición del origen para poder volver a extraerlo en alta resolución. */
  absPath: string;
  season: number;
  episode: number;
  seconds: number;
  stats: SmartStats;
  scores: SmartScores;
  /** Qué tan típico es su paleta respecto al conjunto (0–1). */
  representativeness: number;
  final: number;
}

export interface PoolEpisode {
  absPath: string;
  season: number;
  number: number;
  duration: number | null;
}

/** Instantes candidatos: lejos de la intro (≥ 90 s) y del cierre; reparte N posiciones dentro de la ventana segura. */
function candidateTimes(duration: number, count: number, phase = 0): number[] {
  const lo = Math.max(duration * 0.12, Math.min(90, duration * 0.3));
  const hi = Math.max(lo + 1, duration * 0.62);
  return Array.from({ length: count }, (_, i) => lo + ((hi - lo) * (i + 0.5 + phase * 0.37)) / (count + 0.5));
}

const cosine = (a: Float32Array, b: Float32Array) => {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
};

export interface PoolOptions {
  episodes: number;
  perEpisode: number;
  width: number;
  /** Elimina duplicados (distancia de Hamming ≤ umbral). */
  dupDistance: number;
  log?: (msg: string) => void;
  onProgress?: (done: number, total: number) => void;
}

/** Reparte hasta `count` episodios de forma uniforme. */
export function spreadEpisodes<T>(eps: T[], count: number): T[] {
  if (eps.length <= count) return eps;
  const idx = new Set<number>();
  for (let i = 0; i < count; i++) idx.add(Math.round((i * (eps.length - 1)) / (count - 1)));
  return [...idx].sort((a, b) => a - b).map((i) => eps[i]!);
}

/**
 * Construye el conjunto de candidatos: extrae muchos fotogramas de varios episodios, descarta negros, créditos y
 * borrosos, elimina duplicados y ordena por puntuación (con un bonus por ser representativo de la paleta de la serie).
 */
export async function buildPool(tools: MediaTools, episodes: PoolEpisode[], opts: PoolOptions): Promise<SmartCandidate[]> {
  const regular = episodes.filter((e) => e.season > 0 && e.duration && e.duration >= 5);
  const source = (regular.length ? regular : episodes.filter((e) => e.duration && e.duration >= 5));
  const chosen = spreadEpisodes(source, opts.episodes);
  const raw: SmartCandidate[] = [];
  const total = chosen.length * opts.perEpisode;
  let done = 0;
  for (const [ei, ep] of chosen.entries()) {
    for (const t of candidateTimes(ep.duration!, opts.perEpisode, ei % 3)) {
      done++;
      opts.onProgress?.(done, total);
      try {
        const frame = await extractFrame(tools, ep.absPath, t, opts.width, 20_000);
        const stats = await analyzeSmart(frame);
        if (stats.mean < 45 || stats.mean > 232 || stats.stdev < 22 || creditsLike(stats)) continue;
        raw.push({ frame, absPath: ep.absPath, season: ep.season, episode: ep.number, seconds: t, stats, scores: scoreFrame(stats), representativeness: 0, final: 0 });
      } catch (err) {
        opts.log?.(`Fotograma omitido (S${ep.season}E${ep.number} @${Math.round(t)}s): ${(err as Error).message}`);
      }
    }
  }
  if (raw.length === 0) return [];

  // Borrosos: se descarta el cuarto menos nítido del conjunto (si hay suficiente donde elegir).
  let pool = raw;
  if (raw.length >= 8) {
    const sorted = raw.map((c) => c.stats.sharpVar).sort((a, b) => a - b);
    const cut = sorted[Math.floor(sorted.length * 0.25)]!;
    pool = raw.filter((c) => c.stats.sharpVar >= cut);
  }
  // Representatividad: similitud de la paleta con la paleta media del conjunto.
  const mean = new Float32Array(12);
  for (const c of pool) for (let i = 0; i < 12; i++) mean[i]! += c.stats.hue[i]! / pool.length;
  for (const c of pool) {
    c.representativeness = cosine(c.stats.hue, mean);
    // Un póster necesita un recorte 2:3 limpio: sin composición clara (sujeto cortado o ausente) el fotograma pierde mucho.
    c.final = c.scores.overall * (0.25 + 0.75 * c.scores.exposure * c.scores.exposure) * (0.85 + 0.3 * c.representativeness) * (0.35 + 0.65 * Math.min(1, c.scores.composition * 2.2));
  }
  pool.sort((a, b) => b.final - a.final);
  // Duplicados: se queda el mejor de cada grupo de fotogramas casi idénticos.
  const kept: SmartCandidate[] = [];
  for (const c of pool) if (!kept.some((k) => hamming(k.stats.hash, c.stats.hash) <= opts.dupDistance)) kept.push(c);
  return kept;
}

/** Recorta un fotograma con una ventana en fracciones (extrae; la composición final redimensiona). */
export async function applyCrop(frame: Buffer, crop: Crop): Promise<Buffer> {
  const { width, height } = await sharp(frame).metadata();
  if (!width || !height) return frame;
  const left = Math.max(0, Math.min(width - 2, Math.round(crop.x * width)));
  const top = Math.max(0, Math.min(height - 2, Math.round(crop.y * height)));
  return sharp(frame)
    .extract({ left, top, width: Math.max(2, Math.min(width - left, Math.round(crop.w * width))), height: Math.max(2, Math.min(height - top, Math.round(crop.h * height))) })
    .toBuffer();
}
