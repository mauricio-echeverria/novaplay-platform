import { describe, expect, it } from 'vitest';
import { buildHeartbeat, newPlaybackId } from '../src/lib/telemetry';

describe('telemetría de reproducción', () => {
  it('latido sin reproducción: solo dispositivo, sesión, página y visibilidad', () => {
    const h = buildHeartbeat(null, '/series/x', true);
    expect(h).toMatchObject({ page: '/series/x', visible: true });
    expect('playback' in h).toBe(false);
  });
  it('latido con reproducción: redondea y sanea posición/duración', () => {
    const h = buildHeartbeat({ playbackId: 'pb-12345678', episodeId: 'ep1', read: () => ({ state: 'paused', position: 12.3456, duration: Number.NaN }) }, '/watch/ep1', false) as { playback: { position: number; duration: number | null; state: string } };
    expect(h.playback).toMatchObject({ state: 'paused', position: 12.3, duration: null });
  });
  it('los ids de reproducción son opacos y cumplen el patrón del servidor', () => {
    const a = newPlaybackId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
    expect(newPlaybackId()).not.toBe(a);
  });
});
