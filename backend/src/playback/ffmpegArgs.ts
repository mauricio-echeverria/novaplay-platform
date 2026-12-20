import type { Plan } from './planner.js';
import type { DetailedSource } from './probeDetail.js';

export type Encoder = 'h264_videotoolbox' | 'libx264';
const MAX_HEIGHT = 1080;

export interface ArgsInput {
  src: string;
  out: string;
  plan: Plan;
  info: DetailedSource;
  encoder: Encoder;
  /** Hilos de libx264 (limitados para no saturar el equipo). */
  threads: number;
}

/** Filtro de vídeo: cuadra el píxel (SAR), fuerza dimensiones pares y limita a 1080p. Nunca amplía la resolución. */
export function videoFilter(info: Pick<DetailedSource, 'width' | 'height' | 'sar'>): string | null {
  const w = info.width ?? 0;
  const h = info.height ?? 0;
  const square = Math.abs(info.sar - 1) < 0.01;
  if (w && h && square && w % 2 === 0 && h % 2 === 0 && h <= MAX_HEIGHT) return null;
  const sarW = square ? 'iw' : 'iw*sar';
  if (h > MAX_HEIGHT) return `scale='trunc(${sarW}*${MAX_HEIGHT}/ih/2)*2':${MAX_HEIGHT},setsar=1`;
  return `scale='trunc(${sarW}/2)*2':'trunc(ih/2)*2',setsar=1`;
}

/** Argumentos de FFmpeg (sin shell, un argumento por elemento). El original solo se lee: la salida va a un archivo nuevo. */
export function buildArgs({ src, out, plan, info, encoder, threads }: ArgsInput): string[] {
  const a: string[] = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-fflags', '+genpts'];
  const vt = encoder === 'h264_videotoolbox';
  // Decodificación por hardware solo cuando hay recodificación y el códec lo permite (HEVC/H.264); si falla, FFmpeg cae a software.
  if (plan.video === 'h264' && vt && (info.videoCodec === 'hevc' || info.videoCodec === 'h264')) a.push('-hwaccel', 'videotoolbox');
  a.push('-i', src, '-map', '0:v:0');
  if (plan.audioStream !== null && plan.audio !== 'none') a.push('-map', `0:${plan.audioStream}`);
  a.push('-sn', '-dn', '-map_chapters', '-1', '-map_metadata', '-1');
  if (plan.video === 'copy') {
    a.push('-c:v', 'copy');
    if (info.videoCodec === 'hevc') a.push('-tag:v', 'hvc1');
    if (info.videoCodec === 'av1') a.push('-tag:v', 'av01');
  } else {
    const vf = videoFilter(info);
    if (vf) a.push('-vf', vf);
    if (vt) a.push('-c:v', 'h264_videotoolbox', '-q:v', '65', '-allow_sw', '0', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', '120');
    else a.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-threads', String(threads));
  }
  if (plan.audio === 'copy') a.push('-c:a', 'copy');
  else if (plan.audio === 'aac') a.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2');
  else a.push('-an');
  a.push('-movflags', '+faststart', '-f', 'mp4', '-y', out);
  return a;
}
