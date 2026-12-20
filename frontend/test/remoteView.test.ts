import { describe, expect, it } from 'vitest';
import type { ConnectDeviceDto, PlayerSnapshot } from '@contracts/connect';
import { defaultDevice, remoteContext, remoteControls } from '../src/lib/remoteView';

const snap = (o: Partial<PlayerSnapshot> = {}): PlayerSnapshot => ({
  episodeId: 'a0a3404e7671', state: 'playing', position: 10, duration: 100, title: 'T', seriesName: 'Dragon Ball', season: 1, number: 3, movie: false, posterUrl: null,
  hasNext: true, hasPrevious: true, audio: [{ index: 1, label: 'JPN' }, { index: 2, label: 'ESP' }], audioSel: 1, subtitles: [{ index: 3, label: 'ESP' }], subtitleSel: null, volume: 1,
  caps: ['volume', 'audio', 'subtitles', 'next', 'previous'], ...o,
});
const dev = (o: Partial<ConnectDeviceDto>): ConnectDeviceDto => ({ id: 'pd1', name: 'Sala', kind: 'tv', profileId: 'p', profileName: 'Ana', createdAt: 1, lastSeen: 1, online: true, preferred: false, player: null, ...o });

describe('NovaPlay Remote: controles según dispositivo y contenido', () => {
  it('serie con todas las capacidades: muestra anterior, siguiente, audio, subtítulos y volumen', () => {
    expect(remoteControls(snap())).toEqual({ transport: true, next: true, previous: true, audio: true, subtitles: true, volume: true });
  });
  it('película: nunca anterior/siguiente aunque el dispositivo los anunciara', () => {
    const c = remoteControls(snap({ movie: true, seriesName: 'Summer Wars', season: null, number: null }));
    expect(c.next).toBe(false);
    expect(c.previous).toBe(false);
    expect(remoteContext(snap({ movie: true, seriesName: 'Summer Wars', season: null, number: null }))).toBe('PELÍCULA');
  });
  it('no simula lo que el dispositivo no anuncia', () => {
    const c = remoteControls(snap({ caps: [] }));
    expect(c).toMatchObject({ transport: true, next: false, previous: false, audio: false, subtitles: false, volume: false });
    expect(remoteControls(snap({ audio: [{ index: 1, label: 'JPN' }] })).audio).toBe(false); // una sola pista: nada que cambiar
  });
  it('sin reproducción activa no hay transporte', () => {
    expect(remoteControls(null).transport).toBe(false);
    expect(remoteControls(snap({ state: 'idle' })).transport).toBe(false);
  });
  it('contexto de serie: nombre · temporada y episodio', () => {
    expect(remoteContext(snap())).toBe('Dragon Ball · T1 · E3');
  });
  it('dispositivo por defecto: preferido conectado > primero conectado > primero', () => {
    expect(defaultDevice([dev({ id: 'a' }), dev({ id: 'b', preferred: true })])?.id).toBe('b');
    expect(defaultDevice([dev({ id: 'a', online: false }), dev({ id: 'b' })])?.id).toBe('b');
    expect(defaultDevice([dev({ id: 'a', online: false })])?.id).toBe('a');
    expect(defaultDevice([])).toBeNull();
  });
});
