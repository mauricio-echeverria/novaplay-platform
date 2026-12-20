import { describe, expect, it } from 'vitest';
import { parseRange } from '../src/streaming/range.js';
import { isPrivateAddress } from '../src/utils/network.js';
import { isInside } from '../src/utils/safePath.js';

describe('parseRange', () => {
  it('sin cabecera => none', () => expect(parseRange(undefined, 100)).toEqual({ kind: 'none' }));
  it('a-b', () => expect(parseRange('bytes=0-9', 100)).toEqual({ kind: 'range', start: 0, end: 9 }));
  it('a- (hasta el final)', () => expect(parseRange('bytes=50-', 100)).toEqual({ kind: 'range', start: 50, end: 99 }));
  it('-n (sufijo)', () => expect(parseRange('bytes=-10', 100)).toEqual({ kind: 'range', start: 90, end: 99 }));
  it('-n mayor que el archivo', () => expect(parseRange('bytes=-500', 100)).toEqual({ kind: 'range', start: 0, end: 99 }));
  it('recorta end al tamaño', () => expect(parseRange('bytes=90-500', 100)).toEqual({ kind: 'range', start: 90, end: 99 }));
  it('inicio fuera de rango => unsatisfiable', () => {
    expect(parseRange('bytes=100-', 100)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=-0', 100)).toEqual({ kind: 'unsatisfiable' });
  });
  it('archivo vacío => unsatisfiable', () => expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' }));
  it.each(['bytes=abc', 'bytes=-', 'bytes=9-3', 'garbage', 'bytes=1-2-3'])('inválido: %s', (h) =>
    expect(parseRange(h, 100)).toEqual({ kind: 'invalid' }),
  );
  it('multi-rango y unidades desconocidas se ignoran', () => {
    expect(parseRange('bytes=0-1,5-6', 100)).toEqual({ kind: 'none' });
    expect(parseRange('items=0-1', 100)).toEqual({ kind: 'none' });
  });
});

describe('utils', () => {
  it('isInside bloquea escapes', () => {
    expect(isInside('/m/serie', '/m/serie/a/b.mp4')).toBe(true);
    expect(isInside('/m/serie', '/m/serie/../secreto')).toBe(false);
    expect(isInside('/m/serie', '/m/serie-otra/x')).toBe(false);
  });
  it('isPrivateAddress', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:192.168.1.50', '10.0.0.4', '172.16.5.5', '172.31.0.1', '192.168.0.10', 'fe80::1', 'fd12::1'])
      expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '::ffff:1.2.3.4', '2001:db8::1', undefined])
      expect(isPrivateAddress(a), String(a)).toBe(false);
  });
});
