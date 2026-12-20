import type { ConnectDeviceDto, DeviceCap, PlayerSnapshot } from '@contracts/connect';
import { formatTime } from './format';

/** Qué controles muestra el celular: solo los que el dispositivo anuncia y el contenido admite (películas: sin anterior/siguiente). */
export function remoteControls(p: PlayerSnapshot | null) {
  const active = !!p && p.state !== 'idle';
  const has = (c: DeviceCap) => active && p!.caps.includes(c);
  return {
    transport: active,
    next: has('next') && !p!.movie && p!.hasNext,
    previous: has('previous') && !p!.movie && p!.hasPrevious,
    audio: has('audio') && p!.audio.length > 1,
    subtitles: has('subtitles') && p!.subtitles.length > 0,
    volume: has('volume'),
  };
}

/** Línea de contexto: «PELÍCULA», o «Serie · T1 · E3». */
export function remoteContext(p: PlayerSnapshot): string {
  return p.movie ? 'PELÍCULA' : `${p.seriesName ?? ''}${p.season !== null && p.number !== null ? ` · T${p.season} · E${p.number}` : ''}`.replace(/^ · /, '');
}
export const remoteProgress = (p: PlayerSnapshot) => `${formatTime(p.position)} / ${formatTime(p.duration)}`;

/** Dispositivo por defecto: el preferido si está conectado, si no el primero conectado. */
export function defaultDevice(list: ConnectDeviceDto[]): ConnectDeviceDto | null {
  return list.find((d) => d.preferred && d.online) ?? list.find((d) => d.online) ?? list[0] ?? null;
}
