/** Contratos compartidos (backend ↔ frontend) del motor de reproducción. Solo tipos: el frontend los importa con `import type`. */

export type PlaybackMode = 'direct' | 'remux' | 'audio-transcode' | 'video-transcode';
export type PlaybackStage = 'queued' | 'remux' | 'audio' | 'video';
type PlaybackStatus = 'ready' | 'preparing' | 'failed';

/** Capacidades REALES del navegador (canPlayType / MediaSource / MediaCapabilities), más lo aprendido de fallos previos. */
export interface ClientCaps {
  /** Códecs de vídeo decodificables en MP4: h264, hevc, vp9, av1, vp8, mpeg4. Un sufijo ":10" indica 10 bits (p. ej. "h264:10"). */
  video: string[];
  /** aac, mp3, opus, vorbis, flac, ac3, eac3. */
  audio: string[];
  /** Contenedores que el elemento <video> abre directamente: mp4, webm, matroska. */
  containers: string[];
}

export interface PlaybackTrack {
  /** Índice absoluto del flujo en el archivo (el que usa FFmpeg con -map 0:<index>). */
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number | null;
  isDefault: boolean;
  /** Solo subtítulos: texto (convertible a WebVTT) frente a imagen (PGS/VobSub: no convertible). */
  textual?: boolean;
}

export interface PlaybackSourceInfo {
  container: string | null;
  videoCodec: string | null;
  profile: string | null;
  pixFmt: string | null;
  bitDepth: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrate: number | null;
  durationSeconds: number | null;
  audioTracks: PlaybackTrack[];
  subtitleTracks: PlaybackTrack[];
}

export interface PlaybackResponse {
  episodeId: string;
  engine: { available: boolean; encoder: string | null; hardware: boolean };
  mode: PlaybackMode;
  /** Explicación legible de por qué se eligió este modo. */
  reason: string;
  status: PlaybackStatus;
  stage: PlaybackStage | null;
  /** Progreso REAL (0–1) medido a partir de FFmpeg; null cuando no es medible. */
  progress: number | null;
  speed: number | null;
  etaSeconds: number | null;
  /** Ruta relativa al archivo que reproducir (sin ?pb=). null mientras se prepara. */
  url: string | null;
  cached: boolean;
  error: string | null;
  source: PlaybackSourceInfo | null;
  selectedAudio: number | null;
  video: { action: 'copy' | 'h264'; encoder: string | null } | null;
  audio: { action: 'copy' | 'aac' | 'none' } | null;
  variantBytes: number | null;
}
