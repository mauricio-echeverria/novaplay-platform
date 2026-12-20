import { describe, expect, it } from 'vitest';
import { pickTrack, trackMatches } from '../src/lib/prefs';

const tracks = [
  { index: 1, language: 'jpn', title: null },
  { index: 2, language: 'spa', title: 'Latino' },
  { index: 3, language: 'eng', title: null },
];
describe('preferencias de pistas', () => {
  it('elige solo pistas que existen', () => {
    expect(pickTrack(tracks, 'jpn')?.index).toBe(1);
    expect(pickTrack(tracks, 'eng')?.index).toBe(3);
    expect(pickTrack(tracks, 'fra')).toBeUndefined();
    expect(pickTrack(tracks, undefined)).toBeUndefined();
  });
  it('distingue latino de castellano y cae a la otra variante si falta', () => {
    expect(pickTrack(tracks, 'lat')?.index).toBe(2);
    expect(trackMatches({ language: 'spa', title: 'Castellano' }, 'lat')).toBe(false);
    expect(pickTrack([{ index: 5, language: 'spa', title: null }], 'lat')?.index).toBe(5);
  });
});
