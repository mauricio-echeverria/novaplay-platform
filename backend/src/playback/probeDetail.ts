import type { PlaybackSourceInfo, PlaybackTrack } from '../contracts/playback.js';
import { run, type MediaTools } from '../media/tools.js';

interface Stream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  bits_per_raw_sample?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  sample_aspect_ratio?: string;
  channels?: number;
  disposition?: { default?: number; attached_pic?: number };
  tags?: { language?: string; title?: string };
}
interface Out {
  format?: { duration?: string; format_name?: string; bit_rate?: string };
  streams?: Stream[];
}

/** Información de origen más fina que la del catálogo: perfil, bits, SAR, pistas por defecto. Se pide solo al reproducir. */
export interface DetailedSource extends PlaybackSourceInfo {
  /** Relación de aspecto del píxel (1 = cuadrado). */
  sar: number;
  /** Extensión del archivo (para distinguir WebM de Matroska, que FFprobe nombra igual). */
  ext: string;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const frac = (v: string | undefined): number | null => {
  const m = /^(\d+)\/(\d+)$/.exec(v ?? '');
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
};
const TEXT_SUBS = new Set(['ass', 'ssa', 'subrip', 'srt', 'mov_text', 'webvtt', 'text']);

function bitDepth(s: Stream): number | null {
  const raw = num(s.bits_per_raw_sample);
  if (raw) return raw;
  const m = /(\d{2})(le|be)?$/.exec(s.pix_fmt ?? '');
  if (m && Number(m[1]) >= 9) return Number(m[1]);
  return s.pix_fmt ? 8 : null;
}

const track = (s: Stream, textual?: boolean): PlaybackTrack => ({
  index: s.index,
  codec: s.codec_name ?? 'desconocido',
  language: s.tags?.language && s.tags.language !== 'und' ? s.tags.language : null,
  title: s.tags?.title ?? null,
  channels: num(s.channels),
  isDefault: s.disposition?.default === 1,
  ...(textual === undefined ? {} : { textual }),
});

export function parseDetailed(json: Out, ext: string): DetailedSource {
  const streams = json.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const names = (json.format?.format_name ?? '').split(',');
  const sarParts = /^(\d+):(\d+)$/.exec(v?.sample_aspect_ratio ?? '');
  const sar = sarParts && Number(sarParts[2]) > 0 && Number(sarParts[1]) > 0 ? Number(sarParts[1]) / Number(sarParts[2]) : 1;
  return {
    container: names.includes('mp4') ? 'mp4' : names.includes('matroska') ? (ext === '.webm' ? 'webm' : 'matroska') : names.includes('avi') ? 'avi' : (names[0] ?? null),
    videoCodec: v?.codec_name ?? null,
    profile: v?.profile ?? null,
    pixFmt: v?.pix_fmt ?? null,
    bitDepth: v ? bitDepth(v) : null,
    width: num(v?.width),
    height: num(v?.height),
    fps: frac(v?.avg_frame_rate) ?? frac(v?.r_frame_rate),
    bitrate: num(json.format?.bit_rate),
    durationSeconds: num(json.format?.duration),
    audioTracks: streams.filter((s) => s.codec_type === 'audio').map((s) => track(s)),
    subtitleTracks: streams.filter((s) => s.codec_type === 'subtitle').map((s) => track(s, TEXT_SUBS.has(s.codec_name ?? ''))),
    sar,
    ext,
  };
}

export async function probeDetailed(tools: MediaTools, file: string, ext: string, timeoutMs = 20_000): Promise<DetailedSource> {
  const out = await run(tools.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-i', file], { timeoutMs });
  return parseDetailed(JSON.parse(out.toString('utf8')) as Out, ext);
}
