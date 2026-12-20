/**
 * Telemetría del reproductor para el Control Center (solo dentro de tu red local, sin terceros).
 *  - deviceId: aleatorio y persistente en este navegador (clave propia; no toca progreso ni favoritos). No identifica personas.
 *  - sessionId: uno por pestaña (sessionStorage).
 *  - playbackId: uno por episodio abierto; viaja como ?pb= al streaming (opaco, sin datos sensibles).
 * Latido cada 15 s y eventos de reproducción. Los fallos se ignoran: la reproducción nunca depende de esto.
 */
import { PROFILE_HEADER, getProfileToken } from './profileAuth';

const DEVICE_KEY = 'homeflix:device:v1';
const SESSION_KEY = 'homeflix:session:v1';
const HEARTBEAT_MS = 15_000;

const rand = (bytes = 12): string => {
  const a = new Uint8Array(bytes);
  (globalThis.crypto ?? ({ getRandomValues: (x: Uint8Array) => x.map(() => Math.floor(Math.random() * 256)) } as Crypto)).getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, bytes * 2);
};

function stored(storage: Storage | undefined, key: string): string {
  try {
    let v = storage?.getItem(key) ?? null;
    if (!v || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) {
      v = rand(12);
      storage?.setItem(key, v);
    }
    return v;
  } catch {
    return rand(12); // almacenamiento bloqueado: identificador efímero
  }
}

export const getDeviceId = () => stored(typeof localStorage === 'undefined' ? undefined : localStorage, DEVICE_KEY);
const getSessionId = () => stored(typeof sessionStorage === 'undefined' ? undefined : sessionStorage, SESSION_KEY);
export const newPlaybackId = () => rand(10);

export type PlayState = 'playing' | 'paused' | 'buffering' | 'ended';
export interface PlaybackSource {
  playbackId: string;
  episodeId: string;
  read: () => { state: PlayState; position: number; duration: number | null };
}

let source: PlaybackSource | null = null;
let seqFor = '';
let seq = 0;
/** Número de secuencia creciente por reproducción: el servidor descarta eventos repetidos o fuera de orden. */
const nextSeq = (pb: string): number => {
  if (seqFor !== pb) { seqFor = pb; seq = 0; }
  return ++seq;
};
let page = '/';
let timer: number | undefined;
let failures = 0;

const clean = (n: number | null | undefined) => (n !== null && n !== undefined && Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null);

export function buildHeartbeat(src: PlaybackSource | null, pageName: string, visible: boolean) {
  const base = { deviceId: getDeviceId(), sessionId: getSessionId(), page: pageName, visible };
  if (!src) return base;
  const r = src.read();
  return { ...base, playback: { playbackId: src.playbackId, seq: nextSeq(src.playbackId), episodeId: src.episodeId, state: r.state, position: clean(r.position) ?? 0, duration: clean(r.duration) } };
}

function post(path: string, body: unknown, keepalive = false): void {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = getProfileToken();
    if (token) headers[PROFILE_HEADER] = token;
    void fetch(path, { method: 'POST', headers, body: JSON.stringify(body), keepalive }).then(
      (r) => {
        failures = r.ok ? 0 : failures + 1;
      },
      () => {
        failures++;
      },
    );
  } catch {
    failures++;
  }
}

function heartbeat(): void {
  if (failures >= 5 && Math.random() > 0.2) return; // servidor sin el servicio o caído: se espacian los intentos
  post('/api/session/heartbeat', buildHeartbeat(source, page, document.visibilityState !== 'hidden'));
}

export function setPage(path: string): void {
  page = path;
  heartbeat();
}

export function setPlaybackSource(s: PlaybackSource | null): void {
  source = s;
  heartbeat();
}

export type PlaybackEventType = 'play' | 'pause' | 'resume' | 'buffer' | 'seek' | 'error' | 'finish' | 'stop' | 'reconnect' | 'startup';
export function playbackEvent(type: PlaybackEventType, extra: { message?: string; value?: number } = {}, beacon = false): void {
  if (!source) return;
  const r = source.read();
  const body = { deviceId: getDeviceId(), sessionId: getSessionId(), playbackId: source.playbackId, episodeId: source.episodeId, type, state: type === 'finish' ? 'ended' : r.state, seq: nextSeq(source.playbackId), position: clean(r.position) ?? 0, duration: clean(r.duration), ...(beacon ? { profileToken: getProfileToken() ?? undefined } : {}), ...extra };
  if (beacon && typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon('/api/session/playback-event', new Blob([JSON.stringify(body)], { type: 'application/json' }));
    return;
  }
  post('/api/session/playback-event', body, true);
}

export function startTelemetry(): () => void {
  heartbeat();
  timer = window.setInterval(heartbeat, HEARTBEAT_MS);
  const onVis = () => heartbeat();
  const onHide = () => playbackEvent('stop', {}, true);
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onHide);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', onHide);
  };
}
