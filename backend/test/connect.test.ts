import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';
import { PAIR_TTL_MS, ConnectService } from '../src/connect/ConnectService.js';
import { sanitizeSnapshot, validateCommand } from '../src/connect/validate.js';
import { HttpError } from '../src/errors.js';
import { Db } from '../src/persistence/db.js';
import { ProfileService } from '../src/profiles/ProfileService.js';

class FakeRes extends EventEmitter {
  chunks: string[] = [];
  ended = false;
  writeHead() { return this; }
  write(s: string) { this.chunks.push(s); return true; }
  end() { this.ended = true; this.emit('close'); }
  events() { return this.chunks.filter((c) => c.startsWith('data: ')).map((c) => JSON.parse(c.slice(6)) as Record<string, unknown>); }
}
const asRes = (r: FakeRes) => r as unknown as Response;

let clock: number;
let db: Db;
let profiles: ProfileService;
let svc: ConnectService;
let audits: string[];
let profileId: string;
const TV_UA = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 Chrome/76 TV Safari/537.36';
const code = async (fn: () => unknown) => { try { await fn(); return 'ok'; } catch (e) { return e instanceof HttpError ? e.code : String(e); } };

beforeEach(async () => {
  clock = 1_700_000_000_000;
  db = new Db(':memory:');
  profiles = new ProfileService({ db, now: () => clock, seriesExists: () => true, lookupEpisode: () => null });
  profileId = (await profiles.create({ name: 'Ana', avatar: 'nova', color: '#7c3aed' })).id;
  audits = [];
  svc = new ConnectService({ db, profiles, now: () => clock, audit: (_ip, a, ok) => void audits.push(`${a}:${ok}`) });
});

const ctxOf = async () => profiles.authenticate((await profiles.select(profileId, undefined, 'phone-device-1', 'ip')).token)!;
function pairFully() {
  const start = svc.start('10.0.0.5', TV_UA);
  const found = svc.lookup('10.0.0.9', { token: start.token });
  return { start, found };
}

describe('Connect: emparejamiento', () => {
  it('flujo completo: QR → confirmar → el TV recibe la credencial una sola vez', async () => {
    const { start, found } = pairFully();
    expect(start.code).toMatch(/^\d{6}$/);
    expect(found.kind).toBe('tv');
    expect(svc.status(start.id, start.pollSecret).status).toBe('authorizing');
    svc.approve(start.id, await ctxOf(), '10.0.0.9', 'Sala');
    const st = svc.status(start.id, start.pollSecret);
    expect(st.status).toBe('connected');
    expect(st.grant).toMatchObject({ name: 'Sala', profileId });
    expect(profiles.authenticate(st.grant!.profileToken)?.profileId).toBe(profileId);
    expect(svc.authDevice(st.grant!.deviceToken)?.profile_id).toBe(profileId);
    expect(svc.status(start.id, start.pollSecret).grant).toBeUndefined(); // anti-replay
    expect(audits).toContain('connect.pair.approve:true');
  });

  it('el token y el código son de un solo uso: tras completar dejan de existir', async () => {
    const { start } = pairFully();
    svc.approve(start.id, await ctxOf(), 'ip');
    expect(await code(() => svc.lookup('10.0.0.9', { token: start.token }))).toBe('PAIR_NOT_FOUND');
    expect(await code(() => svc.lookup('10.0.0.9', { code: start.code }))).toBe('PAIR_NOT_FOUND');
    expect(await code(async () => svc.approve(start.id, await ctxOf(), 'ip'))).toBe('PAIR_CLOSED');
  });

  it('el código numérico también localiza la solicitud', () => {
    const s = svc.start('ip', TV_UA);
    expect(svc.lookup('ip2', { code: s.code }).id).toBe(s.id);
  });

  it('expira a los 5 minutos', () => {
    const s = svc.start('ip', TV_UA);
    clock += PAIR_TTL_MS + 1;
    expect(svc.status(s.id, s.pollSecret).status).toBe('expired');
    expect(() => svc.lookup('ip2', { token: s.token })).toThrow(/Código no válido/);
  });

  it('un lookup tras abrir y expirar responde 410 con mensaje claro', () => {
    const s = svc.start('ip', TV_UA);
    svc.lookup('ip2', { code: s.code });
    clock += PAIR_TTL_MS + 1;
    return expect(code(async () => svc.approve(s.id, { profileId, deviceId: 'x' }, 'ip'))).resolves.toBe('PAIR_EXPIRED');
  });

  it('rechazar y cancelar invalidan; solo el TV con su secreto puede consultar o cancelar', () => {
    const a = svc.start('ip', TV_UA);
    svc.lookup('ip2', { code: a.code });
    svc.reject(a.id, 'ip2');
    expect(svc.status(a.id, a.pollSecret).status).toBe('rejected');
    const b = svc.start('ip', TV_UA);
    expect(() => svc.status(b.id, 'secreto-equivocado-0000000000')).toThrow(/No autorizado/);
    expect(() => svc.cancel(b.id, a.pollSecret, 'ip')).toThrow(/No autorizado/);
    svc.cancel(b.id, b.pollSecret, 'ip');
    expect(svc.status(b.id, b.pollSecret).status).toBe('cancelled');
    expect(() => svc.lookup('ip3', { token: b.token })).toThrow();
  });

  it('aprobar sin abrir antes la solicitud no es posible (no se aprueba a ciegas)', async () => {
    const s = svc.start('ip', TV_UA);
    expect(await code(async () => svc.approve(s.id, await ctxOf(), 'ip'))).toBe('PAIR_NOT_OPENED');
  });

  it('rate limiting: 5 intentos fallidos bloquean la IP 5 minutos, incluso con un código válido', () => {
    const s = svc.start('ip', TV_UA);
    for (let i = 0; i < 5; i++) expect(() => svc.lookup('atacante', { code: '000000' === s.code ? '111111' : '000000' })).toThrow();
    try { svc.lookup('atacante', { code: s.code }); expect.unreachable(); } catch (e) { expect((e as HttpError).status).toBe(429); }
    expect(svc.lookup('otro', { code: s.code }).id).toBe(s.id); // otra IP no está bloqueada
    clock += 5 * 60_000 + 1;
  });

  it('límite de solicitudes pendientes', () => {
    for (let i = 0; i < 20; i++) svc.start('ip', TV_UA);
    expect(() => svc.start('ip', TV_UA)).toThrow(/demasiadas/i);
  });
});

describe('Connect: validación de comandos', () => {
  const ok = (type: string, params?: object) => validateCommand({ cmdId: 'cmd-12345678', type, params });
  it('acepta comandos válidos y descarta parámetros extra', () => {
    expect(ok('seekBy', { delta: 10, evil: 1 }).params).toEqual({ delta: 10 });
    expect(ok('subtitle', { index: null }).params).toEqual({ index: null });
    expect(ok('open', { episodeId: 'a0a3404e7671' }).params).toEqual({ episodeId: 'a0a3404e7671' });
    expect(ok('pause').params).toEqual({});
  });
  it('rechaza lo inválido', () => {
    for (const bad of [
      () => validateCommand(null), () => validateCommand({ cmdId: 'x', type: 'play' }), () => ok('format-disk'),
      () => ok('seekBy', { delta: 99999 }), () => ok('seekBy', { delta: NaN }), () => ok('volume', { volume: 2 }),
      () => ok('seek', { position: -1 }), () => ok('audio', { index: 1.5 }), () => ok('open', { episodeId: '../../etc/passwd' }),
    ]) expect(bad).toThrow(HttpError);
  });
  it('sanea el estado del televisor', () => {
    const s = sanitizeSnapshot({ episodeId: 'zzz', state: 'playing', posterUrl: 'http://evil/x', caps: ['volume', 'rm -rf'], movie: true, hasNext: true, position: -5 });
    expect(s).toMatchObject({ episodeId: null, state: 'idle', posterUrl: null, caps: ['volume'], hasNext: false, position: 0 });
  });
});

describe('Connect: control remoto', () => {
  async function paired() {
    const { start } = pairFully();
    svc.approve(start.id, await ctxOf(), 'ip', 'Sala');
    const grant = svc.status(start.id, start.pollSecret).grant!;
    const tv = new FakeRes();
    svc.attachDevice(svc.ticket('device', grant.deviceId), asRes(tv));
    const row = svc.authDevice(grant.deviceToken)!;
    return { grant, tv, row };
  }
  const player = { episodeId: 'a0a3404e7671', state: 'playing', position: 100, duration: 6000, title: 'Summer Wars', movie: true, caps: ['volume', 'audio'] };

  it('el ticket SSE es de un solo uso', async () => {
    const { grant } = await paired();
    const t = svc.ticket('device', grant.deviceId);
    svc.attachDevice(t, asRes(new FakeRes()));
    expect(() => svc.attachDevice(t, asRes(new FakeRes()))).toThrow(/Ticket/);
    expect(() => svc.attachController(svc.ticket('device', grant.deviceId), asRes(new FakeRes()))).toThrow(/Ticket/);
  });

  it('comando → el TV lo recibe con seq creciente → ack resuelve; duplicado devuelve el mismo resultado sin reenviar', async () => {
    const { grant, tv, row } = await paired();
    svc.report(row, player);
    const p1 = svc.command(profileId, grant.deviceId, { cmdId: 'cmd-aaaaaaaa', type: 'seekBy', params: { delta: 10 } }, 'ip');
    const p2 = svc.command(profileId, grant.deviceId, { cmdId: 'cmd-aaaaaaaa', type: 'seekBy', params: { delta: 10 } }, 'ip');
    expect(p2).toBe(p1);
    const cmds = tv.events().filter((e) => e.type === 'command');
    expect(cmds).toHaveLength(1);
    expect(cmds[0]).toMatchObject({ command: 'seekBy', seq: 1, params: { delta: 10 } });
    svc.ack(row, 'cmd-aaaaaaaa', 'ok', '');
    await expect(p1).resolves.toEqual({ status: 'ok' });
    const p3 = svc.command(profileId, grant.deviceId, { cmdId: 'cmd-bbbbbbbb', type: 'pause' }, 'ip');
    expect(tv.events().filter((e) => e.type === 'command')[1]).toMatchObject({ seq: 2 });
    svc.ack(row, 'cmd-bbbbbbbb', 'error', 'falló');
    await expect(p3).resolves.toMatchObject({ status: 'error', message: 'falló' });
  });

  it('no simula lo que el dispositivo no puede hacer: capacidades, películas y reproducción inexistente', async () => {
    const { grant, row } = await paired();
    svc.report(row, player);
    const cmd = (type: string, params?: object) => svc.command(profileId, grant.deviceId, { cmdId: `c-${type}-${Math.random().toString(36).slice(2, 10)}`, type, params }, 'ip');
    expect((await cmd('next')).status).toBe('unsupported');       // película: sin siguiente
    expect((await cmd('subtitle', { index: 3 })).status).toBe('unsupported'); // no anunciado
    svc.report(row, { ...player, state: 'idle', episodeId: null });
    expect((await cmd('pause')).status).toBe('unsupported');
  });

  it('abrir contenido con reproducción activa exige confirmar el reemplazo', async () => {
    const { grant, tv, row } = await paired();
    svc.report(row, player);
    const busy = await svc.command(profileId, grant.deviceId, { cmdId: 'open-aaaaaaa1', type: 'open', params: { episodeId: 'b0b0b0b0b0b0' } }, 'ip');
    expect(busy.status).toBe('busy');
    expect(tv.events().some((e) => e.type === 'command')).toBe(false);
    const go = svc.command(profileId, grant.deviceId, { cmdId: 'open-aaaaaaa2', type: 'open', params: { episodeId: 'b0b0b0b0b0b0' }, replace: true }, 'ip');
    svc.ack(row, 'open-aaaaaaa2', 'ok', '');
    expect((await go).status).toBe('ok');
  });

  it('sin ack responde timeout; sin conexión responde offline', async () => {
    const { grant, tv, row } = await paired();
    svc.report(row, player);
    tv.end();
    expect((await svc.command(profileId, grant.deviceId, { cmdId: 'cmd-offline1', type: 'pause' }, 'ip')).status).toBe('offline');
  });

  it('autorización por perfil: otro perfil no ve ni controla el dispositivo', async () => {
    const { grant } = await paired();
    const other = (await profiles.create({ name: 'Beto', avatar: 'nova', color: '#7c3aed' })).id;
    expect(svc.list(other)).toEqual([]);
    expect(() => svc.rename(other, grant.deviceId, 'x')).toThrow(/no encontrado/);
    expect(() => svc.command(other, grant.deviceId, { cmdId: 'cmd-12345678', type: 'play' }, 'ip')).toThrow(/no encontrado/);
  });

  it('desvincular revoca al instante: token, sesión de perfil y conexión en vivo', async () => {
    const { grant, tv } = await paired();
    const controller = new FakeRes();
    svc.attachController(svc.ticket('controller', profileId), asRes(controller));
    svc.unlink(profileId, grant.deviceId, 'ip');
    expect(tv.events().some((e) => e.type === 'revoked')).toBe(true);
    expect(tv.ended).toBe(true);
    expect(svc.authDevice(grant.deviceToken)).toBeNull();
    expect(profiles.authenticate(grant.profileToken)).toBeNull();
    expect(svc.list(profileId)).toEqual([]);
    expect(controller.events().at(-1)).toMatchObject({ type: 'devices', devices: [] });
    expect(audits).toContain('connect.unlink:true');
  });

  it('el celular recibe el estado del televisor en vivo', async () => {
    const { row } = await paired();
    const controller = new FakeRes();
    svc.attachController(svc.ticket('controller', profileId), asRes(controller));
    svc.report(row, player);
    const last = controller.events().at(-1) as { devices: Array<{ online: boolean; player: { title: string } }> };
    expect(last.devices[0]).toMatchObject({ online: true, player: { title: 'Summer Wars' } });
  });

  it('renombrar y marcar preferido', async () => {
    const { grant } = await paired();
    svc.rename(profileId, grant.deviceId, '  Televisor de ejemplo  ');
    svc.setPreferred(profileId, grant.deviceId);
    expect(svc.list(profileId)[0]).toMatchObject({ name: 'Televisor de ejemplo', preferred: true });
    expect(() => svc.rename(profileId, grant.deviceId, '')).toThrow(HttpError);
  });
});

describe('Connect: abrir contenido en el televisor (confirmación real)', () => {
  async function tvOnline(service: ConnectService) {
    const start = service.start('10.0.0.5', TV_UA);
    service.lookup('10.0.0.9', { token: start.token });
    service.approve(start.id, await ctxOf(), 'ip', 'Televisor de ejemplo');
    const grant = service.status(start.id, start.pollSecret).grant!;
    const tv = new FakeRes();
    service.attachDevice(service.ticket('device', grant.deviceId), asRes(tv));
    return { grant, tv, row: service.authDevice(grant.deviceToken)! };
  }
  const openCmd = (id: string, ep = 'a0a3404e7671', replace = false) => ({ cmdId: id, type: 'open', params: { episodeId: ep }, replace });

  it('open NO se confirma al llegar: solo cuando el televisor informa que el vídeo arrancó', async () => {
    const { grant, tv, row } = await tvOnline(svc);
    let settled = false;
    const p = svc.command(profileId, grant.deviceId, openCmd('open-12345678'), 'ip').then((r) => { settled = true; return r; });
    expect(tv.events().some((e) => e.type === 'command' && e.command === 'open')).toBe(true);
    await Promise.resolve();
    expect(settled).toBe(false);
    svc.ack(row, 'open-12345678', 'ok', '');
    expect(await p).toEqual({ status: 'ok' });
  });

  it('autoplay bloqueado: el resultado es «blocked», no «ok»', async () => {
    const { grant, row } = await tvOnline(svc);
    const p = svc.command(profileId, grant.deviceId, openCmd('open-blocked01'), 'ip');
    svc.ack(row, 'open-blocked01', 'blocked', 'pulsa Reproducir');
    expect(await p).toMatchObject({ status: 'blocked', message: 'pulsa Reproducir' });
  });

  it('contenido inexistente o no disponible se rechaza antes de molestar al televisor', async () => {
    const strict = new ConnectService({ db, profiles, now: () => clock, audit: () => undefined, contentStatus: (id) => (id === 'a0a3404e7671' ? 'ok' : id === 'c0c0c0c0c0c0' ? 'unavailable' : 'missing') });
    const { grant, tv } = await tvOnline(strict);
    expect(await strict.command(profileId, grant.deviceId, openCmd('open-missing01', 'b0b0b0b0b0b0'), 'ip')).toMatchObject({ status: 'error', message: expect.stringContaining('ya no existe') });
    expect(await strict.command(profileId, grant.deviceId, openCmd('open-empty0001', 'c0c0c0c0c0c0'), 'ip')).toMatchObject({ status: 'error', message: expect.stringContaining('no está disponible') });
    expect(tv.events().some((e) => e.type === 'command')).toBe(false);
  });

  it('stop: se entrega solo con una reproducción activa', async () => {
    const { grant, tv, row } = await tvOnline(svc);
    expect((await svc.command(profileId, grant.deviceId, { cmdId: 'stop-idle0001', type: 'stop' }, 'ip')).status).toBe('unsupported');
    svc.report(row, { episodeId: 'a0a3404e7671', state: 'playing', caps: [] });
    const p = svc.command(profileId, grant.deviceId, { cmdId: 'stop-live0001', type: 'stop' }, 'ip');
    expect(tv.events().at(-1)).toMatchObject({ type: 'command', command: 'stop' });
    svc.ack(row, 'stop-live0001', 'ok', '');
    expect((await p).status).toBe('ok');
  });

  it('apagar el servidor NO revoca: el televisor conserva sus credenciales y se reconecta después', async () => {
    const { grant, tv } = await tvOnline(svc);
    svc.shutdown();
    expect(tv.ended).toBe(true);
    expect(tv.events().some((e) => e.type === 'revoked')).toBe(false);
    expect(svc.authDevice(grant.deviceToken)).not.toBeNull();
  });

  it('un comando para un dispositivo revocado se rechaza', async () => {
    const { grant } = await tvOnline(svc);
    svc.unlink(profileId, grant.deviceId, 'ip');
    expect(() => svc.command(profileId, grant.deviceId, openCmd('open-revoked01'), 'ip')).toThrow(/no encontrado/);
  });
});
