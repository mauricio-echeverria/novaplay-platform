import { describe, expect, it } from 'vitest';
import { pinSubmit, validPin } from '../src/lib/pinFlow';

const f = { confirm: true, step: 1 as const, first: '', error: null };
describe('flujo de PIN', () => {
  it('valida 4–8 dígitos', () => {
    expect(validPin('1234')).toBe(true);
    expect(validPin('123')).toBe(false);
    expect(validPin('123456789')).toBe(false);
    expect(validPin('12a4')).toBe(false);
  });
  it('sin confirmación termina al primer envío', () => expect(pinSubmit({ ...f, confirm: false }, '4321')).toEqual({ done: '4321' }));
  it('crear: pide confirmación y acepta si coincide', () => {
    const r1 = pinSubmit(f, '2468');
    expect(r1).toEqual({ next: { confirm: true, step: 2, first: '2468', error: null } });
    expect(pinSubmit((r1 as { next: typeof f }).next, '2468')).toEqual({ done: '2468' });
  });
  it('si no coincide vuelve a empezar con error', () => {
    const r = pinSubmit({ ...f, step: 2, first: '2468' }, '1357') as { next: typeof f };
    expect(r.next.step).toBe(1);
    expect(r.next.first).toBe('');
    expect(r.next.error).toMatch(/no coinciden/);
  });
  it('rechaza PIN inválido sin avanzar', () => expect((pinSubmit(f, '12') as { next: typeof f }).next.step).toBe(1));
});
