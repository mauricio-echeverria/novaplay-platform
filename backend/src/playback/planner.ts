import type { ClientCaps, PlaybackMode, PlaybackTrack } from '../contracts/playback.js';
import type { DetailedSource } from './probeDetail.js';

export interface Plan {
  mode: PlaybackMode;
  reason: string;
  video: 'copy' | 'h264';
  audio: 'copy' | 'aac' | 'none';
  /** Índice absoluto del flujo de audio elegido (null si no hay audio). */
  audioStream: number | null;
}

export interface PlanOptions {
  /** Pista de audio pedida por el usuario (índice absoluto de flujo). */
  audio?: number;
  /** Modo mínimo exigido (p. ej. tras un fallo real de reproducción): el plan nunca es más ligero que éste. */
  force?: PlaybackMode;
}

const ORDER: PlaybackMode[] = ['direct', 'remux', 'audio-transcode', 'video-transcode'];
/** Códecs que MP4 puede contener sin recodificar (VP8/Vorbis no son estándar en MP4). */
const MP4_VIDEO = new Set(['h264', 'hevc', 'av1', 'vp9', 'mpeg4', 'mpeg2video']);
const MP4_AUDIO = new Set(['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac']);

const norm = (c: string | null) => (c ?? '').toLowerCase();

function nativeAudio(tracks: PlaybackTrack[]): PlaybackTrack | undefined {
  return tracks.find((t) => t.isDefault) ?? tracks[0];
}

/** ¿Decodifica el cliente este vídeo? Tiene en cuenta los 10 bits (token "códec:10"). */
function videoSupported(src: Pick<DetailedSource, 'videoCodec' | 'bitDepth'>, caps: ClientCaps): boolean {
  const c = norm(src.videoCodec);
  if (!c) return false;
  const deep = (src.bitDepth ?? 8) > 8;
  return caps.video.includes(deep ? `${c}:10` : c);
}

const containerSupported = (src: Pick<DetailedSource, 'container'>, caps: ClientCaps) => !!src.container && caps.containers.includes(src.container);

/**
 * Decide cómo reproducir un archivo en un cliente concreto. Pura y determinista: se basa en las capacidades REALES
 * del cliente y en lo que FFprobe encontró dentro del archivo, no en la extensión ni en el User-Agent.
 * Orden de preferencia: Direct Play → Remux → Audio Transcode → Video Transcode.
 */
export function planPlayback(src: DetailedSource, caps: ClientCaps, opts: PlanOptions = {}): Plan {
  const native = nativeAudio(src.audioTracks);
  const chosen = (opts.audio !== undefined ? src.audioTracks.find((t) => t.index === opts.audio) : undefined) ?? native;
  const vOk = videoSupported(src, caps);
  const aCodec = norm(chosen?.codec ?? null);
  const aOk = !chosen || caps.audio.includes(aCodec);
  const sameAudio = !chosen || chosen.index === native?.index;
  const vCopyable = MP4_VIDEO.has(norm(src.videoCodec));
  const aCopyable = !chosen || MP4_AUDIO.has(aCodec);
  const audioStream = chosen?.index ?? null;

  let plan: Plan;
  if (vOk && aOk && sameAudio && containerSupported(src, caps)) {
    plan = { mode: 'direct', video: 'copy', audio: chosen ? 'copy' : 'none', audioStream, reason: `El dispositivo reproduce ${label(src)} directamente: se sirve el archivo original.` };
  } else if (vOk && vCopyable && aOk && aCopyable) {
    const why = !sameAudio ? 'Se eligió otra pista de audio' : !containerSupported(src, caps) ? `El contenedor ${src.container ?? 'del archivo'} no se abre directamente` : 'Se prepara una copia compatible';
    plan = { mode: 'remux', video: 'copy', audio: chosen ? 'copy' : 'none', audioStream, reason: `${why}: se cambia el contenedor a MP4 sin recodificar (rápido y sin pérdida).` };
  } else if (vOk && vCopyable) {
    plan = { mode: 'audio-transcode', video: 'copy', audio: 'aac', audioStream, reason: `El dispositivo no reproduce el audio ${aCodec.toUpperCase()}: solo se convierte el audio a AAC; el vídeo no se toca.` };
  } else {
    plan = {
      mode: 'video-transcode',
      video: 'h264',
      audio: !chosen ? 'none' : aOk && aCopyable ? 'copy' : 'aac',
      audioStream,
      reason: `El dispositivo no reproduce ${label(src)}${(src.bitDepth ?? 8) > 8 ? ` (${src.bitDepth} bits)` : ''}: se convierte a H.264 conservando la resolución.`,
    };
  }

  // Un fallo real de reproducción exige un modo al menos tan pesado como el indicado.
  if (opts.force && ORDER.indexOf(opts.force) > ORDER.indexOf(plan.mode)) {
    const video = opts.force === 'video-transcode' || !vCopyable ? 'h264' : 'copy';
    const audio = !chosen ? 'none' : opts.force === 'audio-transcode' || !aOk || !aCopyable ? 'aac' : 'copy';
    plan = {
      mode: video === 'h264' ? 'video-transcode' : audio === 'aac' ? 'audio-transcode' : 'remux',
      video,
      audio,
      audioStream,
      reason: `${plan.reason} Un intento anterior falló en este dispositivo: se usa un modo más compatible.`,
    };
  }
  return plan;
}

function label(src: Pick<DetailedSource, 'container' | 'videoCodec'>): string {
  return `${(src.videoCodec ?? 'vídeo').toUpperCase()}${src.container ? ` en ${src.container === 'matroska' ? 'MKV' : src.container.toUpperCase()}` : ''}`;
}
