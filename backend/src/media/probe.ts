import { run, type MediaTools } from './tools.js';
import type { MediaInfoDto, MediaTrackDto } from '../library/types.js';

export type MediaInfo = Omit<MediaInfoDto, 'playbackWarning'>;

interface FfprobeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  channels?: number;
  disposition?: { attached_pic?: number };
  tags?: { language?: string; title?: string };
}
interface FfprobeOutput {
  format?: { duration?: string; format_name?: string; bit_rate?: string };
  streams?: FfprobeStream[];
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const track = (s: FfprobeStream): MediaTrackDto => ({
  index: s.index,
  codec: s.codec_name ?? 'desconocido',
  language: s.tags?.language && s.tags.language !== 'und' ? s.tags.language : null,
  title: s.tags?.title ?? null,
  channels: num(s.channels),
});

function container(formatName: string | undefined): string | null {
  if (!formatName) return null;
  const names = formatName.split(',');
  for (const preferred of ['mp4', 'matroska', 'webm', 'avi', 'mov']) if (names.includes(preferred)) return preferred;
  return names[0] ?? null;
}

function parseProbe(json: FfprobeOutput): MediaInfo {
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.filter((s) => s.codec_type === 'audio');
  return {
    durationSeconds: num(json.format?.duration),
    width: num(video?.width),
    height: num(video?.height),
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio[0]?.codec_name ?? null,
    container: container(json.format?.format_name),
    bitrate: num(json.format?.bit_rate),
    audioTracks: audio.map(track),
    subtitleTracks: streams.filter((s) => s.codec_type === 'subtitle').map(track),
  };
}

const SAFE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1', 'theora']);
const SAFE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

/** Aviso (no bloqueo) si los códecs suelen fallar en navegadores y Smart TV. */
export function assessPlayback(info: MediaInfo): string | null {
  const issues: string[] = [];
  if (info.videoCodec && !SAFE_VIDEO.has(info.videoCodec)) issues.push(`vídeo ${info.videoCodec.toUpperCase()}`);
  if (info.audioCodec && !SAFE_AUDIO.has(info.audioCodec)) issues.push(`audio ${info.audioCodec.toUpperCase()}`);
  return issues.length ? `Códec poco compatible (${issues.join(', ')}): puede no reproducirse en todos los navegadores o televisores. Recomendado: H.264 + AAC.` : null;
}

export async function probeFile(tools: MediaTools, file: string, timeoutMs = 20_000): Promise<MediaInfo> {
  const out = await run(tools.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-i', file], { timeoutMs });
  return parseProbe(JSON.parse(out.toString('utf8')) as FfprobeOutput);
}
