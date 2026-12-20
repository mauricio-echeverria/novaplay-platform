import { describe, expect, it } from 'vitest';
import { MAX_RETRIES, classifyFailure, nextDelay, resumePosition } from '../src/lib/recovery';

describe('recuperación del reproductor', () => {
  it('clasifica los fallos según la sonda al origen', () => {
    expect(classifyFailure(2, 'network', '/api/stream/x')).toBe('network');
    expect(classifyFailure(4, 'network', '/api/stream/x')).toBe('network'); // Chrome da code 4 cuando el origen no responde
    expect(classifyFailure(4, 503, '/api/stream/x')).toBe('server');
    expect(classifyFailure(4, 404, '/api/playback/e/k/stream')).toBe('replan');
    expect(classifyFailure(4, 404, '/api/stream/x')).toBe('unavailable');
    expect(classifyFailure(4, 422, '/api/stream/x')).toBe('unavailable');
    expect(classifyFailure(3, 206, '/api/stream/x')).toBe('decode');
    expect(classifyFailure(2, 206, '/api/stream/x')).toBe('network');
    expect(classifyFailure(4, 'skipped', '/api/stream/x')).toBe('decode');
  });
  it('los reintentos son limitados (nunca un bucle infinito) y con espera creciente', () => {
    const delays: number[] = [];
    for (let a = 0; ; a++) {
      const d = nextDelay(a);
      if (d === null) break;
      delays.push(d);
      if (a > 20) throw new Error('bucle infinito');
    }
    expect(delays).toHaveLength(MAX_RETRIES);
    expect([...delays].sort((a, b) => a - b)).toEqual(delays);
    expect(nextDelay(MAX_RETRIES)).toBeNull();
    expect(nextDelay(-1)).toBeNull();
  });
  it('la posición de reanudación nunca vuelve a 0 por un error', () => {
    expect(resumePosition(123.4, 50, 1400)).toBe(123.4);
    expect(resumePosition(0, 50, 1400)).toBe(50); // el <video> se reinició: se usa lo guardado
    expect(resumePosition(0.2, null, 1400)).toBeNull();
    expect(resumePosition(1399.5, 50, 1400)).toBe(50); // a punto de terminar: no se reanuda al final
    expect(resumePosition(Number.NaN, undefined, undefined)).toBeNull();
  });
});
