/** Contrato compartido de NovaPlay Connect (emparejamiento y control remoto). Solo `import type` desde el frontend. */

export type PairStatus = 'waiting' | 'authorizing' | 'connected' | 'expired' | 'rejected' | 'cancelled';
export type ConnectDeviceKind = 'tv' | 'mobile' | 'tablet' | 'desktop' | 'unknown';

/** Comandos que un cliente NovaPlay puede ejecutar. Los de pistas/volumen solo si el reproductor los anuncia en `caps`. */
export type CommandType = 'play' | 'pause' | 'seekBy' | 'seek' | 'stop' | 'next' | 'previous' | 'audio' | 'subtitle' | 'volume' | 'open';
export type DeviceCap = 'audio' | 'subtitles' | 'volume' | 'next' | 'previous';

export interface PairStartResponse {
  id: string;
  /** Secreto que solo conoce el televisor: sirve para consultar/cancelar esta solicitud. */
  pollSecret: string;
  /** Token de un solo uso incluido en el QR (no es una credencial permanente). */
  token: string;
  code: string;
  expiresAt: number;
}
export interface PairStatusResponse {
  status: PairStatus;
  expiresAt: number;
  /** Solo se entrega UNA vez, al pasar a `connected`. */
  grant?: { deviceId: string; deviceToken: string; profileToken: string; profileId: string; name: string };
}
export interface PairLookup { id: string; deviceName: string; kind: ConnectDeviceKind; expiresAt: number; status: PairStatus }

export interface PlayerSnapshot {
  episodeId: string | null;
  state: 'idle' | 'playing' | 'paused' | 'buffering';
  position: number;
  duration: number;
  title: string | null;
  seriesName: string | null;
  season: number | null;
  number: number | null;
  movie: boolean;
  posterUrl: string | null;
  hasNext: boolean;
  hasPrevious: boolean;
  audio: { index: number; label: string }[];
  audioSel: number | null;
  subtitles: { index: number; label: string }[];
  subtitleSel: number | null;
  /** Volumen del reproductor (0–1): NO es el volumen físico del televisor. */
  volume: number;
  caps: DeviceCap[];
}

export interface ConnectDeviceDto {
  id: string;
  name: string;
  kind: ConnectDeviceKind;
  profileId: string;
  profileName: string;
  createdAt: number;
  lastSeen: number;
  online: boolean;
  preferred: boolean;
  player: PlayerSnapshot | null;
}

export interface CommandRequest { cmdId: string; type: CommandType; params?: Record<string, unknown>; replace?: boolean }
export type CommandResult = { status: 'ok' } | { status: 'error' | 'unsupported' | 'busy' | 'blocked' | 'offline' | 'timeout'; message: string; player?: PlayerSnapshot | null };

/** Evento servidor → cliente por SSE. */
export type ConnectEvent =
  | { type: 'hello'; deviceId?: string; serverTime: number }
  | { type: 'command'; cmdId: string; seq: number; command: CommandType; params: Record<string, unknown>; expiresAt: number }
  | { type: 'devices'; devices: ConnectDeviceDto[] }
  | { type: 'revoked' };

export interface AdminConnectSnapshot {
  devices: Array<{ id: string; name: string; kind: ConnectDeviceKind; profileId: string; profileName: string; createdAt: number; lastSeen: number; online: boolean; revokedAt: number | null; playing: string | null; controllers: number }>;
  pending: Array<{ id: string; deviceName: string; status: PairStatus; expiresAt: number; ip: string }>;
  controlSessions: number;
}
