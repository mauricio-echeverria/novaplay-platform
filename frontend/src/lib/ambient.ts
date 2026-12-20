import { useEffect, useState } from 'react';

/**
 * Color ambiental de una imagen (Cinematic Edition): un tono medio, algo saturado, que tiñe el fondo
 * alrededor del contenido destacado. Se calcula en el cliente sobre una miniatura de 24×14 (barato) y se cachea.
 * Las imágenes son del mismo origen (/api), así que el canvas no queda "contaminado".
 */
const cache = new Map<string, string>();
const FALLBACK = '120 20 30';

/** Puro: promedia píxeles con peso por saturación y devuelve "r g b" oscurecido para fondos. */
export function ambientFromPixels(data: ArrayLike<number>): string {
  let r = 0;
  let g = 0;
  let b = 0;
  let w = 0;
  for (let i = 0; i + 2 < data.length; i += 4) {
    const pr = data[i]!;
    const pg = data[i + 1]!;
    const pb = data[i + 2]!;
    const max = Math.max(pr, pg, pb);
    const min = Math.min(pr, pg, pb);
    const sat = max === 0 ? 0 : (max - min) / max;
    const weight = 0.15 + sat * sat * 2; // los píxeles con color mandan sobre grises/negros
    r += pr * weight;
    g += pg * weight;
    b += pb * weight;
    w += weight;
  }
  if (w === 0) return FALLBACK;
  let [cr, cg, cb] = [r / w, g / w, b / w];
  // Normaliza a una luminosidad oscura y estable: sirve de "luz" de fondo, nunca compite con el texto.
  const max = Math.max(cr, cg, cb, 1);
  const target = 150;
  [cr, cg, cb] = [cr, cg, cb].map((c) => Math.round(Math.min(255, (c / max) * target))) as [number, number, number];
  return `${cr} ${cg} ${cb}`;
}

function compute(url: string): Promise<string> {
  const hit = cache.get(url);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 14;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(FALLBACK);
        ctx.drawImage(img, 0, 0, 24, 14);
        const value = ambientFromPixels(ctx.getImageData(0, 0, 24, 14).data);
        cache.set(url, value);
        resolve(value);
      } catch {
        resolve(FALLBACK);
      }
    };
    img.onerror = () => resolve(FALLBACK);
    img.src = url;
  });
}

export function useAmbientColor(url: string | null): string {
  const [color, setColor] = useState(() => (url && cache.get(url)) || FALLBACK);
  useEffect(() => {
    if (!url) return setColor(FALLBACK);
    let alive = true;
    void compute(url).then((c) => alive && setColor(c));
    return () => {
      alive = false;
    };
  }, [url]);
  return color;
}
