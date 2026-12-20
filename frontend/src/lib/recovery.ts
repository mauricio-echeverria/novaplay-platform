/**
 * Política de recuperación del reproductor (pura y testeable). El objetivo: ante un corte de red volver exactamente donde
 * se estaba, con las mismas pistas, sin entrar nunca en un bucle infinito de reconexiones.
 */
const RETRY_DELAYS_MS = [1000, 3000, 7000] as const;
export const MAX_RETRIES = RETRY_DELAYS_MS.length;
/** Reproducción continua necesaria tras reconectar para considerar la conexión recuperada y reiniciar el contador. */
export const STABLE_MS = 15_000;
/** Espera máxima a que vuelva la red (evento `online`) antes de rendirse. */
export const OFFLINE_GIVE_UP_MS = 90_000;

export type Failure = 'network' | 'server' | 'unavailable' | 'replan' | 'decode';

/**
 * Qué tipo de fallo es, a partir de la sonda HTTP al origen del vídeo y del código MediaError.
 *  - 'network': no hubo respuesta (servidor/Wi‑Fi caído) o MEDIA_ERR_NETWORK → recuperable.
 *  - 'server' : 5xx/429 → recuperable (el servidor se está reiniciando o saturado).
 *  - 'replan' : la variante adaptada ya no existe (404 en /api/playback/…): hay que pedir un plan nuevo, una vez.
 *  - 'unavailable': 404/410/422/403 en el archivo original → contenido no disponible (no se reintenta).
 *  - 'decode' : el origen responde bien pero el navegador no puede decodificarlo → el motor escala de modo.
 */
export function classifyFailure(mediaErrorCode: number | undefined, probe: 'network' | number | 'skipped', url: string): Failure {
  if (probe === 'network') return 'network';
  if (typeof probe === 'number') {
    if (probe >= 500 || probe === 429 || probe === 408) return 'server';
    if (probe === 404 && url.includes('/api/playback/')) return 'replan';
    if (probe === 404 || probe === 410 || probe === 422 || probe === 403) return 'unavailable';
    if (probe >= 400) return 'unavailable';
    return mediaErrorCode === 2 ? 'network' : 'decode';
  }
  return mediaErrorCode === 2 ? 'network' : 'decode';
}

/** Espera antes del intento nº `attempts+1`, o null si ya se agotaron. */
export function nextDelay(attempts: number): number | null {
  return attempts >= 0 && attempts < MAX_RETRIES ? RETRY_DELAYS_MS[attempts]! : null;
}

/** Última posición válida: la del reproductor si es coherente; si no, la guardada. Nunca retrocede a 0 por un error. */
export function resumePosition(last: number | null | undefined, saved: number | null | undefined, duration: number | null | undefined): number | null {
  const ok = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1 && (!duration || v < duration - 1);
  if (ok(last)) return last;
  if (ok(saved)) return saved;
  return null;
}

/** Buffering continuo (sin error del <video>) tras el cual se sondea el origen para saber si la conexión se perdió. */
export const STALL_PROBE_MS = 8000;

/** Sondea el origen del vídeo con una petición Range mínima (1 byte). Un origen que no responde en `timeoutMs` cuenta como red caída. */
export async function probeSource(url: string, signal?: AbortSignal, timeoutMs = 5000): Promise<'network' | number> {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, cache: 'no-store', signal: ctl.signal });
    void r.body?.cancel();
    return r.status;
  } catch (e) {
    if (signal?.aborted) throw e; // cancelado por quien llama (desmontaje), no por el tiempo de espera
    return 'network';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
