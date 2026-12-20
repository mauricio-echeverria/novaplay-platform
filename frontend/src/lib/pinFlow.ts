/** Lógica pura del flujo de PIN (crear/cambiar con confirmación). La validación real es del servidor. */
export interface PinFlow { confirm: boolean; step: 1 | 2; first: string; error: string | null }
export type PinOutcome = { done: string } | { next: PinFlow };

export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);

export function pinSubmit(f: PinFlow, pin: string): PinOutcome {
  if (!validPin(pin)) return { next: { ...f, error: 'El PIN debe tener de 4 a 8 dígitos.' } };
  if (!f.confirm) return { done: pin };
  if (f.step === 1) return { next: { ...f, step: 2, first: pin, error: null } };
  if (pin !== f.first) return { next: { ...f, step: 1, first: '', error: 'Los PIN no coinciden. Empieza de nuevo.' } };
  return { done: pin };
}
