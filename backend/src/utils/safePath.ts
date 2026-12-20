import path from 'node:path';

/** true si `candidate` es `root` o está dentro de él (ambas rutas absolutas y ya resueltas). */
export function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
