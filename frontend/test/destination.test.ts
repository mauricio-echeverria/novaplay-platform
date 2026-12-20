import { describe, expect, it } from 'vitest';
import { interpretOpen, watchId } from '../src/lib/destination';

describe('destino de reproducción', () => {
  it('solo las rutas /watch/<id> son reproducción', () => {
    expect(watchId('/watch/a0a3404e7671')).toBe('a0a3404e7671');
    for (const x of ['/series/a0a3404e7671', '/watch/xyz', '/watch/a0a3404e7671/extra', '/watch/A0A3404E7671', { pathname: '/watch/a0a3404e7671' }, undefined]) expect(watchId(x)).toBeNull();
  });
  it('éxito, ocupado y errores se traducen sin caer en silencio a reproducción local', () => {
    expect(interpretOpen({ status: 'ok' }, 'Televisor de ejemplo')).toEqual({ kind: 'ok', device: 'Televisor de ejemplo' });
    expect(interpretOpen({ status: 'busy', message: 'x', player: { title: 'Summer Wars' } as never }, 'Televisor de ejemplo')).toEqual({ kind: 'busy', device: 'Televisor de ejemplo', title: 'Summer Wars' });
    expect(interpretOpen({ status: 'offline', message: 'x' }, 'Televisor de ejemplo')).toMatchObject({ kind: 'error', message: expect.stringContaining('no está conectado') });
    expect(interpretOpen({ status: 'timeout', message: 'x' }, 'Televisor de ejemplo')).toMatchObject({ kind: 'error', message: expect.stringContaining('no respondió') });
    expect(interpretOpen({ status: 'error', message: 'Falló' }, 'Televisor de ejemplo')).toMatchObject({ kind: 'error', message: 'Falló' });
  });
});

describe('autoplay bloqueado', () => {
  it('no se informa como reproduciendo: es un estado propio', () => {
    expect(interpretOpen({ status: 'blocked', message: 'x' }, 'Televisor de ejemplo')).toEqual({ kind: 'blocked', device: 'Televisor de ejemplo' });
  });
});
