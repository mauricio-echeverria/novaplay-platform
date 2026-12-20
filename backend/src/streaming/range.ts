export type RangeResult =
  | { kind: 'none' } // sin Range, unidad desconocida o multi-rango: se sirve el archivo completo (200)
  | { kind: 'range'; start: number; end: number } // end inclusivo
  | { kind: 'invalid' } // sintaxis inválida (416)
  | { kind: 'unsatisfiable' }; // fuera del tamaño del archivo (416)

/**
 * Interpreta una cabecera Range de un solo intervalo de bytes (RFC 9110 §14).
 * Soporta "bytes=a-b", "bytes=a-" y "bytes=-n" (últimos n bytes).
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  if (header === undefined) return { kind: 'none' };
  const trimmed = header.trim();
  const eq = trimmed.indexOf('=');
  if (eq === -1) return { kind: 'invalid' };
  if (trimmed.slice(0, eq).trim().toLowerCase() !== 'bytes') return { kind: 'none' };

  const spec = trimmed.slice(eq + 1).trim();
  if (spec.includes(',')) return { kind: 'none' }; // multi-rango: lo ignoramos

  const m = /^(\d*)\s*-\s*(\d*)$/.exec(spec);
  if (!m || (m[1] === '' && m[2] === '')) return { kind: 'invalid' };
  const [, startStr = '', endStr = ''] = m;

  if (size === 0) return { kind: 'unsatisfiable' };

  if (startStr === '') {
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix)) return { kind: 'invalid' };
    if (suffix === 0) return { kind: 'unsatisfiable' };
    return { kind: 'range', start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start)) return { kind: 'invalid' };
  if (endStr === '') {
    return start >= size ? { kind: 'unsatisfiable' } : { kind: 'range', start, end: size - 1 };
  }
  const end = Number(endStr);
  if (!Number.isSafeInteger(end) || end < start) return { kind: 'invalid' };
  if (start >= size) return { kind: 'unsatisfiable' };
  return { kind: 'range', start, end: Math.min(end, size - 1) };
}
