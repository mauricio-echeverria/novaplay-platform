import type { CommandResult } from '@contracts/connect';

export type PlayNotice =
  | { kind: 'ok'; device: string }
  | { kind: 'busy'; device: string; title: string | null }
  | { kind: 'blocked'; device: string }
  | { kind: 'error'; device: string; message: string };

/** Traduce la respuesta del televisor a lo que ve la persona. Nunca se cae a reproducir en local sin que lo pida. */
export function interpretOpen(r: CommandResult, device: string): PlayNotice {
  if (r.status === 'ok') return { kind: 'ok', device };
  if (r.status === 'blocked') return { kind: 'blocked', device };
  if (r.status === 'busy') return { kind: 'busy', device, title: r.player?.title ?? null };
  const message = r.status === 'offline' ? `«${device}» no está conectado. Abre NovaPlay en ese dispositivo.` : r.status === 'timeout' ? `«${device}» no respondió a tiempo.` : r.message;
  return { kind: 'error', device, message };
}

/** Id de reproducción de una ruta `/watch/:id`, o null si la ruta no es de reproducción. */
export const watchId = (to: unknown): string | null => (typeof to === 'string' ? /^\/watch\/([a-f0-9]{12})$/.exec(to)?.[1] ?? null : null);
