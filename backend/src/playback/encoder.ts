import type { Encoder } from './ffmpegArgs.js';
import { run, type MediaTools } from '../media/tools.js';

export interface EncoderChoice {
  encoder: Encoder;
  hardware: boolean;
  /** Por qué se eligió (para diagnóstico). */
  note: string;
}

/**
 * Elige el encoder H.264. En 'auto' se PRUEBA h264_videotoolbox con una codificación real de un fotograma (que esté
 * listado en `-encoders` no basta); si falla se usa libx264. No se asume que la aceleración exista.
 */
export async function detectEncoder(tools: MediaTools, pref: 'auto' | 'videotoolbox' | 'libx264' = 'auto'): Promise<EncoderChoice> {
  if (pref === 'libx264') return { encoder: 'libx264', hardware: false, note: 'forzado por configuración' };
  try {
    await run(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.2', '-frames:v', '2', '-c:v', 'h264_videotoolbox', '-allow_sw', '0', '-f', 'null', '-'], { timeoutMs: 10_000 });
    return { encoder: 'h264_videotoolbox', hardware: true, note: 'VideoToolbox verificado con una codificación de prueba' };
  } catch (err) {
    return { encoder: 'libx264', hardware: false, note: `VideoToolbox no disponible (${(err as Error).message.slice(0, 80)}); se usa libx264` };
  }
}
