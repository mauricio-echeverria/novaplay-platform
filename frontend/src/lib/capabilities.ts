import type { ClientCaps, PlaybackMode } from '@contracts/playback';

/**
 * Capacidades REALES de este dispositivo: se preguntan al navegador (canPlayType + MediaCapabilities) en vez de deducirse del
 * User-Agent o de la extensión. Además se recuerdan los fallos reales de reproducción (aprendizaje por dispositivo).
 */

const LEARN_KEY = 'homeflix:playback-learned:v1';

interface Learned {
  video: string[];
  audio: string[];
  containers: string[];
}

const VIDEO_TESTS: Array<[string, string]> = [
  ['h264', 'avc1.640028'],
  ['h264:10', 'avc1.6E0028'],
  ['hevc', 'hvc1.1.6.L120.B0'],
  ['hevc:10', 'hvc1.2.4.L120.B0'],
  ['vp9', 'vp09.00.40.08'],
  ['vp9:10', 'vp09.02.40.10'],
  ['av1', 'av01.0.08M.08'],
  ['av1:10', 'av01.0.08M.10'],
  ['mpeg4', 'mp4v.20.9'],
];
const AUDIO_TESTS: Array<[string, string]> = [
  ['aac', 'mp4a.40.2'],
  ['mp3', 'mp4a.6B'],
  ['opus', 'opus'],
  ['flac', 'flac'],
  ['ac3', 'ac-3'],
  ['eac3', 'ec-3'],
];

const probe = document.createElement('video');
const can = (type: string) => !!probe.canPlayType(type);

async function decodes(contentType: string, fallback: boolean): Promise<boolean> {
  const mc = (navigator as Navigator & { mediaCapabilities?: MediaCapabilities }).mediaCapabilities;
  if (!mc?.decodingInfo) return fallback;
  try {
    const r = await mc.decodingInfo({ type: 'file', video: { contentType, width: 1920, height: 1080, bitrate: 5_000_000, framerate: 24 } });
    return r.supported;
  } catch {
    return fallback;
  }
}

function readLearned(): Learned {
  try {
    const j = JSON.parse(localStorage.getItem(LEARN_KEY) ?? '{}') as Partial<Learned>;
    return { video: j.video ?? [], audio: j.audio ?? [], containers: j.containers ?? [] };
  } catch {
    return { video: [], audio: [], containers: [] };
  }
}

/** Recuerda que este dispositivo falló con un códec/contenedor (solo se llama tras confirmar que el modo alternativo sí reproduce). */
export function learnFailure(kind: keyof Learned, value: string): void {
  const l = readLearned();
  if (!l[kind].includes(value)) l[kind].push(value);
  try {
    localStorage.setItem(LEARN_KEY, JSON.stringify(l));
  } catch {
    /* almacenamiento lleno o bloqueado: simplemente no se aprende */
  }
  cached = null;
}

let cached: Promise<ClientCaps> | null = null;

export function detectCapabilities(): Promise<ClientCaps> {
  cached ??= (async () => {
    const video: string[] = [];
    for (const [name, codec] of VIDEO_TESTS) {
      const type = `video/mp4; codecs="${codec}"`;
      if (can(type) && (await decodes(type, true))) video.push(name);
    }
    if (can('video/webm; codecs="vp8"')) video.push('vp8');
    const audio: string[] = [];
    for (const [name, codec] of AUDIO_TESTS) if (can(`video/mp4; codecs="avc1.640028, ${codec}"`) || (name === 'mp3' && can('audio/mpeg'))) audio.push(name);
    if (can('audio/ogg; codecs="vorbis"')) audio.push('vorbis');
    const containers: string[] = [];
    if (can('video/mp4')) containers.push('mp4');
    if (can('video/webm')) containers.push('webm');
    if (can('video/x-matroska')) containers.push('matroska');
    const learned = readLearned();
    return {
      video: video.filter((v) => !learned.video.includes(v.replace(/:10$/, ''))),
      audio: audio.filter((a) => !learned.audio.includes(a)),
      containers: containers.filter((c) => !learned.containers.includes(c)),
    };
  })();
  return cached;
}

export function capsQuery(c: ClientCaps): string {
  return `vc=${c.video.join(',')}&ac=${c.audio.join(',')}&ct=${c.containers.join(',')}`;
}

/** Siguiente modo más compatible tras un fallo real (null si ya no hay alternativa). */
export function escalate(current: PlaybackMode): PlaybackMode | null {
  return current === 'direct' ? 'remux' : current === 'remux' ? 'audio-transcode' : current === 'audio-transcode' ? 'video-transcode' : null;
}
