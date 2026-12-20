import os from 'node:os';

/** Direcciones IPv4 de la LAN de esta máquina (para mostrar URLs de acceso). */
export function getLanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}

/** Loopback y rangos privados (RFC 1918), link-local e IPv6 ULA. */
export function isPrivateAddress(raw: string | undefined): boolean {
  if (!raw) return false;
  let addr = raw.toLowerCase();
  if (addr.startsWith('::ffff:')) addr = addr.slice(7); // IPv4 mapeada en IPv6

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (addr === '::1') return true;
  return /^fe[89ab][0-9a-f]:/.test(addr) || /^f[cd][0-9a-f]{2}:/.test(addr);
}
