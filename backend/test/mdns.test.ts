import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { announceMdns, buildDnsSdArgs } from '../src/network/mdns.js';

function fakeSpawn() {
  const child = Object.assign(new EventEmitter(), { unref: vi.fn(), kill: vi.fn() });
  const fn = vi.fn(() => child);
  return { child, fn: fn as unknown as typeof import('node:child_process').spawn, raw: fn };
}

describe('mDNS _novaplay._tcp', () => {
  it('construye los argumentos de dns-sd', () => {
    expect(buildDnsSdArgs({ port: 3000 }).slice(0, 5)).toEqual(['-R', 'NovaPlay', '_novaplay._tcp', 'local', '3000']);
  });
  it('anuncia en macOS y se detiene con stop()', () => {
    const s = fakeSpawn();
    const a = announceMdns({ port: 3000, platform: 'darwin', spawnFn: s.fn });
    expect(s.raw).toHaveBeenCalledWith('dns-sd', expect.arrayContaining(['-R', '3000']), { stdio: 'ignore' });
    expect(a.active).toBe(true);
    a.stop();
    expect(s.child.kill).toHaveBeenCalledWith('SIGTERM');
    expect(a.active).toBe(false);
  });
  it('no hace nada si MDNS=off o en otra plataforma', () => {
    const s = fakeSpawn();
    expect(announceMdns({ port: 1, enabled: false, platform: 'darwin', spawnFn: s.fn }).active).toBe(false);
    expect(announceMdns({ port: 1, platform: 'linux', spawnFn: s.fn }).active).toBe(false);
    expect(s.raw).not.toHaveBeenCalled();
  });
  it('si dns-sd falla queda inactivo sin lanzar', () => {
    const s = fakeSpawn();
    const logs: string[] = [];
    const a = announceMdns({ port: 1, platform: 'darwin', spawnFn: s.fn, log: (m) => logs.push(m) });
    s.child.emit('error', new Error('ENOENT'));
    expect(a.active).toBe(false);
    expect(logs[0]).toContain('ENOENT');
  });
});
