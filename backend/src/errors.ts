export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** Datos opcionales (p. ej. retryAfter en segundos → cabecera Retry-After). */
    public readonly extra?: { retryAfter?: number },
  ) {
    super(message);
  }
}
