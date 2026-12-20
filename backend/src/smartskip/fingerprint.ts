/**
 * Huella de audio para detectar segmentos que se repiten entre episodios (intros, créditos).
 *
 * Método (tipo Haitsma–Kalker): audio mono a 8 kHz → FFT de 1024 puntos cada 512 muestras (0,064 s) → 33 bandas
 * logarítmicas (300–3400 Hz) → 32 bits por fotograma según el signo de la diferencia de energía entre bandas vecinas y
 * entre fotogramas consecutivos. Dos fragmentos iguales (aunque estén desplazados y con otro volumen) dan huellas
 * casi idénticas; dos fragmentos distintos coinciden en ~50 % de los bits.
 * Sin dependencias: todo es aritmética local. No inventa nada: si no hay coincidencia sostenida, no devuelve resultado.
 */

export const SAMPLE_RATE = 8000;
const FFT_SIZE = 2048;
const HOP = 512;
/** Segundos entre fotogramas de huella. */
export const FRAME_SEC = HOP / SAMPLE_RATE;
const BANDS = 33;
const F_MIN = 300;
const F_MAX = 3400;

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const HANN = (() => {
  const w = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  return w;
})();

/** Límites de banda en índices de la FFT. */
const EDGES = (() => {
  const e: number[] = [];
  const binHz = SAMPLE_RATE / FFT_SIZE;
  for (let b = 0; b <= BANDS; b++) {
    const f = F_MIN * Math.pow(F_MAX / F_MIN, b / BANDS);
    e.push(Math.max(1, Math.round(f / binHz)));
  }
  for (let b = 1; b <= BANDS; b++) if (e[b]! <= e[b - 1]!) e[b] = e[b - 1]! + 1;
  return e;
})();

/** Energía por banda de cada fotograma (para el cálculo de la huella y para detectar silencio). */
function bandEnergies(samples: Int16Array): Float64Array[] {
  const frames: Float64Array[] = [];
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  for (let off = 0; off + FFT_SIZE <= samples.length; off += HOP) {
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = (samples[off + i]! / 32768) * HANN[i]!;
      im[i] = 0;
    }
    fftInPlace(re, im);
    const e = new Float64Array(BANDS);
    for (let b = 0; b < BANDS; b++) {
      let s = 0;
      for (let k = EDGES[b]!; k < EDGES[b + 1]!; k++) s += re[k]! * re[k]! + im[k]! * im[k]!;
      e[b] = s;
    }
    frames.push(e);
  }
  return frames;
}

export interface Fingerprint {
  /** 32 bits por fotograma. */
  bits: Uint32Array;
  /** true si el fotograma tiene audio apreciable (el silencio no cuenta como coincidencia). */
  loud: Uint8Array;
}

export function fingerprint(samples: Int16Array): Fingerprint {
  const en = bandEnergies(samples);
  const n = Math.max(0, en.length - 1);
  const bits = new Uint32Array(n);
  const loud = new Uint8Array(n);
  for (let t = 1; t <= n; t++) {
    let h = 0;
    let total = 0;
    for (let b = 0; b < 32; b++) {
      const cur = en[t]![b]! - en[t]![b + 1]!;
      const prev = en[t - 1]![b]! - en[t - 1]![b + 1]!;
      if (cur - prev > 0) h |= 1 << b;
      total += en[t]![b]!;
    }
    bits[t - 1] = h >>> 0;
    loud[t - 1] = total > 1e-5 ? 1 : 0;
  }
  return { bits, loud };
}

const popcount = (x: number): number => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

export interface Match {
  /** Inicio y fin (en fotogramas) en A y en B. */
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
  /** Longitud en segundos. */
  seconds: number;
  /** 0–1: 1 − tasa de error de bits media en el tramo. */
  quality: number;
}

export interface MatchOptions {
  /** Longitud mínima (s) para aceptar. */
  minSeconds: number;
  /** Bits distintos tolerados por fotograma para contarlo como coincidencia (de 32; el azar da ~16). */
  maxBitDiff?: number;
  /** Fotogramas seguidos que pueden fallar sin cortar el tramo. */
  maxGap?: number;
}

/**
 * Busca el tramo común más largo entre A y B probando todos los desplazamientos. Devuelve null si no hay un tramo
 * sostenido de al menos `minSeconds`. Coste O(|A|·|B|) a 0,128 s/fotograma: ~10 M comparaciones para 6 min × 6 min.
 */
export function bestMatch(a: Fingerprint, b: Fingerprint, opts: MatchOptions): Match | null {
  const maxDiff = opts.maxBitDiff ?? 12;
  const maxGap = opts.maxGap ?? 4;
  const minFrames = Math.ceil(opts.minSeconds / FRAME_SEC);
  const na = a.bits.length;
  const nb = b.bits.length;
  const hold: { best: Match | null } = { best: null };
  let bestLen = 0;
  for (let shift = -(na - minFrames); shift <= nb - minFrames; shift++) {
    // Fotograma i de A ↔ i + shift de B
    const i0 = Math.max(0, -shift);
    const i1 = Math.min(na, nb - shift);
    if (i1 - i0 < minFrames) continue;
    let runStart = -1;
    let lastGood = -1;
    let errSum = 0;
    let goodCount = 0;
    const close = () => {
      if (runStart < 0) return;
      const len = lastGood - runStart + 1;
      if (len >= minFrames && len > bestLen && goodCount / len > 0.8) {
        bestLen = len;
        hold.best = {
          aStart: runStart, aEnd: lastGood + 1, bStart: runStart + shift, bEnd: lastGood + 1 + shift,
          seconds: len * FRAME_SEC, quality: Math.max(0, 1 - errSum / goodCount / 16),
        };
      }
      runStart = -1; lastGood = -1; errSum = 0; goodCount = 0;
    };
    for (let i = i0; i < i1; i++) {
      const j = i + shift;
      const ok = a.loud[i] === 1 && b.loud[j] === 1;
      const d = ok ? popcount((a.bits[i]! ^ b.bits[j]!) >>> 0) : 99;
      if (ok && d <= maxDiff) {
        if (runStart < 0) runStart = i;
        lastGood = i;
        errSum += d;
        goodCount++;
      } else if (runStart >= 0 && i - lastGood > maxGap) close();
    }
    close();
  }
  return hold.best;
}
