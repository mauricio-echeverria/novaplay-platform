import { describe, expect, it } from 'vitest';
import { ambientBlockedPath, getAmbientMinutes, infoPosition, shouldActivateAmbient, shuffle } from '../src/lib/ambientMode';

const gate = { minutes: 5 as const, idleMs: 5 * 60_000, path: '/', videoPlaying: false, dialogOpen: false, hidden: false };
describe('Modo Ambiente', () => {
  it('se activa solo tras la inactividad configurada', () => {
    expect(shouldActivateAmbient(gate)).toBe(true);
    expect(shouldActivateAmbient({ ...gate, idleMs: 5 * 60_000 - 1 })).toBe(false);
    expect(shouldActivateAmbient({ ...gate, minutes: 0 })).toBe(false);
  });
  it('nunca durante reproducción, QR, remoto, diálogos o pestaña oculta', () => {
    expect(shouldActivateAmbient({ ...gate, path: '/watch/abc' })).toBe(false);
    expect(shouldActivateAmbient({ ...gate, path: '/pair' })).toBe(false);
    expect(shouldActivateAmbient({ ...gate, path: '/connect' })).toBe(false);
    expect(shouldActivateAmbient({ ...gate, videoPlaying: true })).toBe(false);
    expect(shouldActivateAmbient({ ...gate, dialogOpen: true })).toBe(false);
    expect(shouldActivateAmbient({ ...gate, hidden: true })).toBe(false);
    expect(ambientBlockedPath('/series/x')).toBe(false);
  });
  it('valor por dispositivo: 10 min en TV, apagado en el resto; respeta el guardado', () => {
    const st = (v: string | null) => ({ getItem: () => v });
    expect(getAmbientMinutes(true, st(null))).toBe(10);
    expect(getAmbientMinutes(false, st(null))).toBe(0);
    expect(getAmbientMinutes(true, st('0'))).toBe(0);
    expect(getAmbientMinutes(false, st('15'))).toBe(15);
    expect(getAmbientMinutes(false, st('7'))).toBe(0); // valor no permitido
  });
  it('el texto rota de esquina y la baraja conserva los elementos', () => {
    expect(new Set([0, 1, 2, 3].map(infoPosition)).size).toBe(4);
    expect(infoPosition(4)).toBe(infoPosition(0));
    const a = [1, 2, 3, 4, 5];
    expect(shuffle(a, () => 0.3).sort()).toEqual(a);
  });
});
