export type ResolutionBucket = '480p' | '720p' | '1080p' | '1440p' | '4K' | 'unknown';
const RESOLUTION_BUCKETS: readonly ResolutionBucket[] = ['480p', '720p', '1080p', '1440p', '4K', 'unknown'];

/** Cubo de resolución a partir de dimensiones reales de FFprobe. Se usa la altura equivalente 16:9 (un 1920×800 con barras es 1080p). */
export function resolutionBucket(width: number | null | undefined, height: number | null | undefined): ResolutionBucket {
  if (!height || height <= 0) return 'unknown';
  const eq = Math.max(height, width ? Math.round((width * 9) / 16) : 0);
  if (eq <= 576) return '480p';
  if (eq <= 800) return '720p';
  if (eq <= 1200) return '1080p';
  if (eq <= 1600) return '1440p';
  return '4K';
}

/** Recuento de episodios disponibles por cubo (una serie puede mezclar resoluciones). */
export function resolutionCounts(eps: Array<{ available: boolean; media: { width: number | null; height: number | null } | null }>): Partial<Record<ResolutionBucket, number>> {
  const out: Partial<Record<ResolutionBucket, number>> = {};
  for (const e of eps) {
    if (!e.available) continue;
    const b = resolutionBucket(e.media?.width, e.media?.height);
    out[b] = (out[b] ?? 0) + 1;
  }
  return out;
}
