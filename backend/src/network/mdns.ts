import { spawn, type ChildProcess } from 'node:child_process';

export interface MdnsOptions {
  port: number;
  /** Nombre visible del servicio. */
  name?: string;
  /** Tipo de servicio (por defecto `_novaplay._tcp`). */
  type?: string;
  /** Desactiva el anuncio (MDNS=off). */
  enabled?: boolean;
  platform?: NodeJS.Platform;
  spawnFn?: typeof spawn;
  log?: (msg: string) => void;
}

export interface MdnsAnnouncer {
  readonly active: boolean;
  stop(): void;
}

const NOOP: MdnsAnnouncer = { active: false, stop() {} };

/** Argumentos de `dns-sd -R <nombre> <tipo> <dominio> <puerto> [TXT…]`. */
export function buildDnsSdArgs(opts: Pick<MdnsOptions, 'port' | 'name' | 'type'>): string[] {
  return ['-R', opts.name ?? 'NovaPlay', opts.type ?? '_novaplay._tcp', 'local', String(opts.port), 'path=/', 'app=novaplay'];
}

/**
 * Anuncia NovaPlay por mDNS/Bonjour en la red local usando `dns-sd` de macOS
 * (sin dependencias). Si no existe (otras plataformas) o falla, no hace nada.
 * El anuncio vive mientras viva el proceso hijo; se cierra con `stop()`.
 */
export function announceMdns(opts: MdnsOptions): MdnsAnnouncer {
  const log = opts.log ?? (() => {});
  if (opts.enabled === false) return NOOP;
  if ((opts.platform ?? process.platform) !== 'darwin') return NOOP;
  let child: ChildProcess;
  try {
    child = (opts.spawnFn ?? spawn)('dns-sd', buildDnsSdArgs(opts), { stdio: 'ignore' });
  } catch (err) {
    log(`mDNS no disponible: ${(err as Error).message}`);
    return NOOP;
  }
  const state = { active: true };
  child.on('error', (err) => {
    state.active = false;
    log(`mDNS no disponible: ${err.message}`);
  });
  child.on('exit', () => {
    state.active = false;
  });
  child.unref();
  return {
    get active() {
      return state.active;
    },
    stop() {
      if (state.active) {
        state.active = false;
        child.kill('SIGTERM');
      }
    },
  };
}
