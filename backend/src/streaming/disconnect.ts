/**
 * Clasificación de errores de conexión. Un cliente que cierra la pestaña, salta en la barra de progreso o pierde el Wi‑Fi
 * corta la conexión: es el funcionamiento normal del streaming por HTTP Range, no un fallo del servidor.
 */
const BENIGN_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ECONNABORTED',
  'ECANCELED',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_UNABLE_TO_PIPE', // la respuesta ya estaba destruida cuando empezó el pipeline (carrera con el cierre)
  'ERR_STREAM_WRITE_AFTER_END',
  'ABORT_ERR',
]);

export function errorCode(err: unknown): string | undefined {
  const e = err as { code?: unknown; name?: unknown; type?: unknown } | null;
  if (e && typeof e.code === 'string') return e.code;
  if (e && e.name === 'AbortError') return 'ABORT_ERR';
  return undefined;
}

/** true si el error solo indica que el cliente se fue (cierre, aborto de petición, socket reiniciado). */
export function isClientDisconnect(err: unknown): boolean {
  const e = err as { type?: unknown } | null;
  if (e && e.type === 'request.aborted') return true; // body-parser/raw-body: el cliente cortó a mitad del cuerpo
  const code = errorCode(err);
  return code !== undefined && BENIGN_CODES.has(code);
}

/** La conexión ya no sirve para escribir (cliente desconectado o respuesta terminada). */
export function responseUnusable(res: { destroyed: boolean; writableEnded: boolean; socket?: { destroyed: boolean } | null }): boolean {
  return res.destroyed || res.writableEnded || !!res.socket?.destroyed;
}
