import path from 'node:path';

export interface FormatInfo {
  extension: string;
  mimeType: string;
  /** Compatible con <video> en navegadores modernos (H.264/AAC en MP4 es la apuesta segura). */
  playable: boolean;
}

const FORMATS: Record<string, { mimeType: string; playable: boolean }> = {
  '.mp4': { mimeType: 'video/mp4', playable: true },
  '.m4v': { mimeType: 'video/mp4', playable: true },
  '.webm': { mimeType: 'video/webm', playable: true },
  '.mov': { mimeType: 'video/quicktime', playable: true },
  '.ogv': { mimeType: 'video/ogg', playable: true },
  '.mkv': { mimeType: 'video/x-matroska', playable: false },
  '.avi': { mimeType: 'video/x-msvideo', playable: false },
  '.wmv': { mimeType: 'video/x-ms-wmv', playable: false },
  '.flv': { mimeType: 'video/x-flv', playable: false },
  '.ts': { mimeType: 'video/mp2t', playable: false },
  '.m2ts': { mimeType: 'video/mp2t', playable: false },
  '.mpg': { mimeType: 'video/mpeg', playable: false },
  '.mpeg': { mimeType: 'video/mpeg', playable: false },
  '.3gp': { mimeType: 'video/3gpp', playable: false },
};

/** Devuelve info del formato si es un archivo multimedia reconocido; si no, null. */
export function getFormat(fileName: string): FormatInfo | null {
  const extension = path.extname(fileName).toLowerCase();
  const f = FORMATS[extension];
  return f ? { extension, ...f } : null;
}
