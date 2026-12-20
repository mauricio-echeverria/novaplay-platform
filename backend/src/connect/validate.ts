import { HttpError } from '../errors.js';
import type { CommandRequest, CommandType, DeviceCap, PlayerSnapshot } from '../contracts/connect.js';

const CMD_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const EPISODE_RE = /^[a-f0-9]{12}$/;
const TYPES: readonly CommandType[] = ['play', 'pause', 'seekBy', 'seek', 'stop', 'next', 'previous', 'audio', 'subtitle', 'volume', 'open'];
const CAPS: readonly DeviceCap[] = ['audio', 'subtitles', 'volume', 'next', 'previous'];

const bad = (msg: string) => new HttpError(400, 'INVALID_COMMAND', msg);
const num = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw bad(`${what} fuera de rango.`);
  return v;
};
const int = (v: unknown, min: number, max: number, what: string): number => {
  const n = num(v, min, max, what);
  if (!Number.isInteger(n)) throw bad(`${what} inválida.`);
  return n;
};

/** Valida y normaliza un comando recibido del celular. Nunca devuelve parámetros que no estén en la lista blanca. */
export function validateCommand(raw: unknown): { cmdId: string; type: CommandType; params: Record<string, unknown>; replace: boolean } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('Comando inválido.');
  const c = raw as Partial<CommandRequest> & Record<string, unknown>;
  if (typeof c.cmdId !== 'string' || !CMD_ID_RE.test(c.cmdId)) throw bad('Identificador de comando inválido.');
  if (typeof c.type !== 'string' || !TYPES.includes(c.type as CommandType)) throw bad('Tipo de comando desconocido.');
  const type = c.type as CommandType;
  const p = c.params && typeof c.params === 'object' && !Array.isArray(c.params) ? (c.params as Record<string, unknown>) : {};
  const params: Record<string, unknown> = {};
  switch (type) {
    case 'seekBy': params.delta = num(p.delta, -600, 600, 'El salto'); break;
    case 'seek': params.position = num(p.position, 0, 1_000_000, 'La posición'); break;
    case 'volume': params.volume = num(p.volume, 0, 1, 'El volumen'); break;
    case 'audio': params.index = int(p.index, 0, 64, 'La pista'); break;
    case 'subtitle': params.index = p.index === null ? null : int(p.index, 0, 5000, 'La pista'); break;
    case 'open':
      if (typeof p.episodeId !== 'string' || !EPISODE_RE.test(p.episodeId)) throw bad('Contenido inválido.');
      params.episodeId = p.episodeId;
      break;
    default: break;
  }
  return { cmdId: c.cmdId, type, params, replace: c.replace === true };
}

/** Capacidad que exige cada comando; el televisor solo acepta lo que su reproductor anuncia. */
export function requiredCap(type: CommandType): DeviceCap | null {
  return type === 'audio' ? 'audio' : type === 'subtitle' ? 'subtitles' : type === 'volume' ? 'volume' : type === 'next' ? 'next' : type === 'previous' ? 'previous' : null;
}

const str = (v: unknown, max = 160): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);
const clampNum = (v: unknown, max = 1_000_000): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, 0), max) : 0);
const tracks = (v: unknown): { index: number; label: string }[] =>
  Array.isArray(v) ? v.slice(0, 40).flatMap((t) => (t && typeof t === 'object' && Number.isInteger((t as { index: unknown }).index) ? [{ index: (t as { index: number }).index, label: str((t as { label: unknown }).label, 80) ?? 'Pista' }] : [])) : [];

/** Sanea el estado que informa el televisor (datos no confiables) antes de guardarlo o reenviarlo. */
export function sanitizeSnapshot(raw: unknown): PlayerSnapshot {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const state = s.state === 'playing' || s.state === 'paused' || s.state === 'buffering' ? s.state : 'idle';
  const episodeId = typeof s.episodeId === 'string' && EPISODE_RE.test(s.episodeId) ? s.episodeId : null;
  const poster = typeof s.posterUrl === 'string' && s.posterUrl.startsWith('/api/') ? s.posterUrl.slice(0, 300) : null;
  return {
    episodeId, state: episodeId ? state : 'idle', position: clampNum(s.position), duration: clampNum(s.duration),
    title: str(s.title), seriesName: str(s.seriesName), season: Number.isInteger(s.season) ? (s.season as number) : null, number: Number.isInteger(s.number) ? (s.number as number) : null,
    movie: s.movie === true, posterUrl: poster, hasNext: s.hasNext === true && s.movie !== true, hasPrevious: s.hasPrevious === true && s.movie !== true,
    audio: tracks(s.audio), audioSel: Number.isInteger(s.audioSel) ? (s.audioSel as number) : null,
    subtitles: tracks(s.subtitles), subtitleSel: Number.isInteger(s.subtitleSel) ? (s.subtitleSel as number) : null,
    volume: Math.min(1, clampNum(s.volume, 1)),
    caps: Array.isArray(s.caps) ? s.caps.filter((c): c is DeviceCap => CAPS.includes(c as DeviceCap)).slice(0, 8) : [],
  };
}
