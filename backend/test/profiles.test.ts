import fs from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db } from '../src/persistence/db.js';
import { ProfileService, type EpisodeLookup } from '../src/profiles/ProfileService.js';
import { hashPassword } from '../src/security/password.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const EPS: Record<string, EpisodeLookup> = {
  e1: { seriesId: 's1', seriesName: 'Serie Uno', season: 1, number: 1, title: 'Primero', durationSeconds: 1000 },
  e2: { seriesId: 's1', seriesName: 'Serie Uno', season: 1, number: 2, title: 'Segundo', durationSeconds: 1000 },
};
let clock = 1_700_000_000_000;
function make() {
  const db = new Db(':memory:');
  const svc = new ProfileService({ db, now: () => clock, seriesExists: (id) => id === 's1' || id === 's2', lookupEpisode: (id) => EPS[id] ?? null });
  return { db, svc };
}
const look = { avatar: 'nova', color: '#7c3aed' };
const DEV_A = 'device-aaaaaaaa';
const DEV_B = 'device-bbbbbbbb';
let seq = 0;
const ev = (o: Partial<Parameters<ProfileService['recordProgress']>[1]> & { playbackId: string }) => ({ seq: ++seq, type: 'tick' as const, state: 'playing' as const, position: 100, duration: 1000, deviceId: DEV_A, episodeId: 'e1', ...o });

describe('perfiles: gestión y PIN', () => {
  it('crea, valida y limita', async () => {
    const { svc } = make();
    const a = await svc.create({ name: '  Ana  ', ...look });
    expect(a.name).toBe('Ana');
    await expect(svc.create({ name: 'ana', ...look })).rejects.toMatchObject({ code: 'NAME_TAKEN' });
    await expect(svc.create({ name: 'X', avatar: 'nope', color: '#7c3aed' })).rejects.toMatchObject({ code: 'INVALID_AVATAR' });
    await expect(svc.create({ name: 'X', avatar: 'nova', color: 'rojo' })).rejects.toMatchObject({ code: 'INVALID_COLOR' });
    await expect(svc.create({ name: '', ...look })).rejects.toMatchObject({ code: 'INVALID_NAME' });
    await expect(svc.create({ name: 'Y', ...look, pin: '12' })).rejects.toMatchObject({ code: 'INVALID_PIN' });
    for (let i = 0; i < 11; i++) await svc.create({ name: `P${i}`, ...look });
    await expect(svc.create({ name: 'Extra', ...look })).rejects.toMatchObject({ code: 'TOO_MANY_PROFILES' });
  });

  it('PIN: se guarda con hash, bloquea tras fallos y no se filtra', async () => {
    const { svc, db } = make();
    const p = await svc.create({ name: 'Con PIN', ...look, pin: '4321' });
    expect(svc.list()[0]).toEqual({ id: p.id, name: 'Con PIN', avatar: 'nova', color: '#7c3aed', hasPin: true });
    expect(JSON.stringify(svc.list())).not.toMatch(/4321|hash/);
    const stored = db.get<{ pin_hash: string }>('SELECT pin_hash FROM profiles')!.pin_hash;
    expect(stored).not.toContain('4321');
    await expect(svc.select(p.id, undefined, DEV_A, 'ip1')).rejects.toMatchObject({ status: 403, code: 'PIN_INVALID' });
    for (let i = 0; i < 4; i++) await expect(svc.select(p.id, '0000', DEV_A, 'ip1')).rejects.toMatchObject({ code: expect.stringMatching(/PIN_INVALID|PIN_LOCKED/) });
    await expect(svc.select(p.id, '4321', DEV_A, 'ip1')).rejects.toMatchObject({ status: 429, code: 'PIN_LOCKED' }); // incluso con el PIN correcto
    await expect(svc.select(p.id, '4321', DEV_A, 'ip2')).resolves.toBeTruthy(); // otro cliente no está bloqueado
    clock += 6 * 60_000;
    await expect(svc.select(p.id, '4321', DEV_A, 'ip1')).resolves.toBeTruthy(); // el bloqueo caduca
  });

  it('cambiar el PIN exige el actual y cierra las sesiones abiertas', async () => {
    const { svc } = make();
    const p = await svc.create({ name: 'A', ...look, pin: '1111' });
    const { token } = await svc.select(p.id, '1111', DEV_A, 'x');
    await expect(svc.update(p.id, { pin: '2222' }, { clientKey: 'x', viaToken: true })).rejects.toMatchObject({ code: 'PIN_INVALID' });
    await svc.update(p.id, { pin: '2222' }, { currentPin: '1111', clientKey: 'x', viaToken: true });
    expect(svc.authenticate(token)).toBeNull();
    await expect(svc.select(p.id, '1111', DEV_A, 'y')).rejects.toMatchObject({ code: 'PIN_INVALID' });
    expect(svc.resetPin).toBeTypeOf('function');
  });

  it('tokens: el profileId nunca autoriza; archivar revoca; un dispositivo = un perfil', async () => {
    const { svc } = make();
    const a = await svc.create({ name: 'A', ...look });
    const b = await svc.create({ name: 'B', ...look });
    expect(svc.authenticate(a.id)).toBeNull();
    expect(svc.authenticate('x'.repeat(43))).toBeNull();
    const ta = await svc.select(a.id, undefined, DEV_A, 'x');
    expect(svc.authenticate(ta.token)).toEqual({ profileId: a.id, deviceId: DEV_A });
    const tb = await svc.select(b.id, undefined, DEV_A, 'x'); // el mismo dispositivo cambia de perfil
    expect(svc.authenticate(ta.token)).toBeNull();
    expect(svc.authenticate(tb.token)?.profileId).toBe(b.id);
    expect(svc.lastProfileOfDevice(DEV_A)).toBe(b.id);
    expect(svc.profileOnDevice(DEV_A)).toEqual({ id: b.id, name: 'B' });
    svc.archive(b.id);
    expect(svc.authenticate(tb.token)).toBeNull();
    expect(svc.list().map((x) => x.name)).toEqual(['A']);
    svc.restore(b.id);
    expect(svc.list().length).toBe(2);
  });

  it('preferencias: solo campos válidos', async () => {
    const { svc } = make();
    const p = await svc.create({ name: 'A', ...look, prefs: { audioLang: 'JPN', subtitleLang: 'es', speed: 9, autoplay: true, basura: 1, subtitlesOn: 'sí' } });
    expect(p.prefs).toEqual({ audioLang: 'jpn', subtitleLang: 'es', speed: 2, autoplay: true });
  });
});

describe('favoritos e historial: aislamiento por perfil', () => {
  it('cada perfil tiene los suyos y sobreviven al archivado', async () => {
    const { svc } = make();
    const a = await svc.create({ name: 'A', ...look });
    const b = await svc.create({ name: 'B', ...look });
    svc.addFavorite(a.id, 's1');
    svc.addFavorite(a.id, 's1'); // idempotente
    svc.addFavorite(b.id, 's2');
    expect(svc.state(a.id).favorites.map((f) => f.seriesId)).toEqual(['s1']);
    expect(svc.state(b.id).favorites.map((f) => f.seriesId)).toEqual(['s2']);
    expect(() => svc.addFavorite(a.id, 'zzz')).toThrow(/Serie no encontrada/);
    const rev = svc.revOf(a.id);
    svc.removeFavorite(a.id, 's1');
    expect(svc.revOf(a.id)).toBe(rev + 1);
    svc.addFavorite(a.id, 's1');
    svc.archive(a.id);
    svc.restore(a.id);
    expect(svc.state(a.id).favorites.length).toBe(1);
  });
});

describe('progreso: conflictos y eventos fuera de orden', () => {
  async function setup() {
    const { svc, db } = make();
    const p = await svc.create({ name: 'A', ...look });
    const ctxA = { profileId: p.id, deviceId: DEV_A };
    const ctxB = { profileId: p.id, deviceId: DEV_B };
    return { svc, db, p, ctxA, ctxB };
  }

  it('guarda posición y no completa por abrir', async () => {
    const { svc, ctxA } = await setup();
    const r = svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 0, state: 'paused' }));
    expect(r.applied).toBe(true);
    expect(r.progress).toMatchObject({ position: 0, completed: false });
    clock += 15_000;
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', position: 120 }));
    expect(svc.state(ctxA.profileId).progress[0]).toMatchObject({ position: 120, duration: 1000, completed: false, deviceId: DEV_A });
  });

  it('la reproducción nueva toma el relevo y la antigua queda superseded', async () => {
    const { svc, ctxA, ctxB } = await setup();
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 50 }));
    clock += 20_000;
    svc.recordProgress(ctxB, ev({ playbackId: 'pbBBBBBB', type: 'play', position: 300, deviceId: DEV_B }));
    clock += 20_000;
    const late = svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', position: 80 })); // A sigue enviando
    expect(late).toMatchObject({ applied: false, reason: 'superseded' });
    expect(late.progress?.position).toBe(300);
    expect(svc.state(ctxA.profileId).progress[0]).toMatchObject({ position: 300, deviceId: DEV_B });
  });

  it('retroceder es válido (no se usa «la posición más alta»)', async () => {
    const { svc, ctxA } = await setup();
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 600 }));
    clock += 6000;
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'seek', position: 100 }));
    expect(svc.state(ctxA.profileId).progress[0]!.position).toBe(100);
  });

  it('eventos repetidos o fuera de orden dentro de la misma reproducción se descartan', async () => {
    const { svc, ctxA } = await setup();
    svc.recordProgress(ctxA, { ...ev({ playbackId: 'pbAAAAAA', type: 'play', position: 10 }), seq: 1 });
    clock += 6000;
    svc.recordProgress(ctxA, { ...ev({ playbackId: 'pbAAAAAA', type: 'pause', position: 300, state: 'paused' }), seq: 5 });
    expect(svc.recordProgress(ctxA, { ...ev({ playbackId: 'pbAAAAAA', type: 'pause', position: 200, state: 'paused' }), seq: 3 })).toMatchObject({ applied: false, reason: 'stale' });
    expect(svc.recordProgress(ctxA, { ...ev({ playbackId: 'pbAAAAAA', type: 'pause', position: 300, state: 'paused' }), seq: 5 })).toMatchObject({ applied: false, reason: 'stale' });
    expect(svc.state(ctxA.profileId).progress[0]!.position).toBe(300);
  });

  it('los latidos se coalescen, los eventos relevantes no', async () => {
    const { svc, ctxA, db } = await setup();
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 10 }));
    clock += 1000;
    expect(svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', position: 11 }))).toMatchObject({ applied: true, reason: 'coalesced' });
    expect(svc.state(ctxA.profileId).progress[0]!.position).toBe(10); // no se escribió
    expect(svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'pause', state: 'paused', position: 12 })).reason).toBeUndefined();
    expect(svc.state(ctxA.profileId).progress[0]!.position).toBe(12);
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM playback_progress')!.n).toBe(1);
  });

  it('completado solo al terminar; reanudar un visto lo vuelve «en curso»', async () => {
    const { svc, ctxA } = await setup();
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 900 }));
    expect(svc.state(ctxA.profileId).progress[0]!.completed).toBe(false);
    clock += 6000;
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'finish', state: 'ended', position: 1000 }));
    expect(svc.state(ctxA.profileId).progress[0]).toMatchObject({ completed: true, position: 1000 });
    clock += 6000;
    svc.recordProgress(ctxA, ev({ playbackId: 'pbCCCCCC', type: 'play', state: 'paused', position: 0 })); // solo abrir
    expect(svc.state(ctxA.profileId).progress[0]!.completed).toBe(true);
    clock += 6000;
    svc.recordProgress(ctxA, ev({ playbackId: 'pbCCCCCC', type: 'resume', position: 30 }));
    expect(svc.state(ctxA.profileId).progress[0]).toMatchObject({ completed: false, position: 30 });
  });

  it('acciones: reiniciar, visto, no visto, ocultar; los eventos tardíos no las deshacen', async () => {
    const { svc, ctxA } = await setup();
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 400 }));
    clock += 6000;
    expect(svc.action(ctxA, 'e1', 'hide')).toMatchObject({ hidden: true, position: 400 });
    expect(svc.action(ctxA, 'e1', 'watched')).toMatchObject({ completed: true, hidden: false });
    expect(svc.action(ctxA, 'e1', 'unwatched')).toMatchObject({ completed: false, position: 0, hidden: true });
    expect(svc.action(ctxA, 'e1', 'restart')).toMatchObject({ completed: false, position: 0, hidden: false });
    clock += 6000;
    expect(svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', position: 500 }))).toMatchObject({ applied: false, reason: 'superseded' });
    expect(svc.state(ctxA.profileId).progress[0]!.position).toBe(0);
    // una reproducción nueva sí continúa
    expect(svc.recordProgress(ctxA, ev({ playbackId: 'pbDDDDDD', type: 'play', position: 20 })).applied).toBe(true);
    expect(() => svc.action(ctxA, 'nope', 'watched')).toThrow(/no encontrado/i);
  });

  it('historial: tiempo visto sin saltos ni pausas; borrar oculta sin reabrir la propiedad', async () => {
    const { svc, ctxA } = await setup();
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 0 }));
    clock += 10_000; svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'tick', position: 10 }));
    clock += 10_000; svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'seek', position: 500 })); // salto: no cuenta
    clock += 10_000; svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'pause', state: 'paused', position: 510 }));
    clock += 600_000; svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'resume', state: 'playing', position: 510 })); // pausa larga: no cuenta
    const h = svc.history(ctxA.profileId);
    expect(h).toHaveLength(1);
    expect(h[0]!.watchedSeconds).toBeGreaterThanOrEqual(19);
    expect(h[0]!.watchedSeconds).toBeLessThanOrEqual(21);
    expect(svc.deleteHistory(ctxA.profileId, h[0]!.id)).toBe(true);
    expect(svc.history(ctxA.profileId)).toHaveLength(0);
    clock += 6000;
    expect(svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'pause', state: 'paused', position: 520 }))).toMatchObject({ applied: true }); // misma reproducción, sigue siendo la propietaria
    expect(svc.history(ctxA.profileId)).toHaveLength(0);
    expect(svc.deleteHistory(ctxA.profileId, h[0]!.id)).toBe(false);
  });

  it('dos perfiles no se mezclan', async () => {
    const { svc, p, ctxA } = await setup();
    const q = await svc.create({ name: 'B', ...look });
    svc.recordProgress(ctxA, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 77 }));
    expect(svc.state(q.id).progress).toEqual([]);
    expect(svc.history(q.id)).toEqual([]);
    svc.recordProgress({ profileId: q.id, deviceId: DEV_B }, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 5, deviceId: DEV_B })); // mismo playbackId en otro perfil: independiente
    expect(svc.state(p.id).progress[0]!.position).toBe(77);
    expect(svc.state(q.id).progress[0]!.position).toBe(5);
  });
});

describe('migración desde localStorage', () => {
  it('previsualiza sin escribir, aplica, es idempotente y no pisa lo más reciente del servidor', async () => {
    const { svc, db } = make();
    const p = await svc.create({ name: 'A', ...look });
    const ctx = { profileId: p.id, deviceId: DEV_A };
    clock = 1_800_000_000_000;
    svc.recordProgress(ctx, ev({ playbackId: 'pbAAAAAA', type: 'play', position: 400, episodeId: 'e2' }));
    const local = {
      favorites: ['s1', 's2', 'desconocida'],
      progress: [
        { episodeId: 'e1', position: 200, duration: 1000, completed: false, updatedAt: clock - 5000 },
        { episodeId: 'e2', position: 50, duration: 1000, completed: false, updatedAt: clock - 100_000 }, // más antiguo que el servidor
        { episodeId: 'zzz', position: 1, duration: 10, completed: false, updatedAt: clock },
      ],
    };
    const dry = svc.importLocal(ctx, local, true);
    expect(dry).toMatchObject({ favorites: { new: 2, unknown: 1 }, progress: { new: 1, keepServer: 1, unknown: 1 }, applied: false });
    expect(svc.state(p.id).favorites).toHaveLength(0);
    const done = svc.importLocal(ctx, local, false);
    expect(done.applied).toBe(true);
    expect(svc.state(p.id).progress.find((x) => x.episodeId === 'e2')!.position).toBe(400);
    expect(svc.state(p.id).progress.find((x) => x.episodeId === 'e1')!.position).toBe(200);
    expect(svc.state(p.id).favorites.map((f) => f.seriesId)).toEqual(['s1', 's2']);
    const again = svc.importLocal(ctx, local, false);
    expect(again).toMatchObject({ favorites: { new: 0, existing: 2 }, progress: { new: 0, newer: 0 }, alreadyImported: true });
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM profile_imports')!.n).toBe(2); // queda registrado
  });
});

describe('perfiles (HTTP + telemetría)', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let epId = '';
  let seriesId = '';
  const dev = 'dispositivo-aaaa1111';
  beforeAll(async () => {
    ctx = await makeTempLibrary({ 'Serie X/Season 01/S01E01.mp4': Buffer.alloc(4096, 1), 'Serie X/Season 01/S01E02.mp4': Buffer.alloc(4096, 2) });
    h = await makeApp(ctx.mediaRoot);
    const s = h.library.listSeries()[0]!;
    seriesId = s.id;
    epId = h.library.getSeries(s.id)!.seasons[0]!.episodes[0]!.id;
  });
  afterAll(async () => { h.app.services.stop(); await ctx.cleanup(); });

  it('crear, elegir, sincronizar entre dos dispositivos y aislar', async () => {
    const created = await request(h.app).post('/api/profiles').send({ name: 'Mauri', avatar: 'bolt', color: '#a78bfa' });
    expect(created.status).toBe(201);
    const pid = created.body.profile.id as string;
    const other = await request(h.app).post('/api/profiles').send({ name: 'Otra', avatar: 'moon', color: '#34d399' });
    expect((await request(h.app).get('/api/profile/state')).status).toBe(401);
    expect((await request(h.app).get('/api/profile/state').set('X-NovaPlay-Profile', pid)).status).toBe(401); // un profileId no es un token

    const selA = await request(h.app).post(`/api/profiles/${pid}/select`).send({ deviceId: 'dispositivo-aaaa1111' });
    const selB = await request(h.app).post(`/api/profiles/${pid}/select`).send({ deviceId: 'dispositivo-bbbb2222' });
    const selO = await request(h.app).post(`/api/profiles/${other.body.profile.id}/select`).send({ deviceId: 'dispositivo-cccc3333' });
    const A = selA.body.token as string, B = selB.body.token as string, O = selO.body.token as string;
    const H = (t: string) => ({ 'X-NovaPlay-Profile': t });

    // A guarda progreso y un favorito mediante la telemetría existente (heartbeat) y la API
    expect((await request(h.app).put(`/api/profile/favorites/${seriesId}`).set(H(A))).status).toBe(200);
    await request(h.app).post('/api/session/playback-event').set(H(A)).send({ deviceId: dev, sessionId: 'sesion-aaaa1111', playbackId: 'pbAAAAAAAA', episodeId: epId, type: 'play', position: 0, duration: 1000, seq: 1 });
    await request(h.app).post('/api/session/heartbeat').set(H(A)).send({ deviceId: dev, sessionId: 'sesion-aaaa1111', page: '/watch', visible: true, playback: { playbackId: 'pbAAAAAAAA', episodeId: epId, state: 'playing', position: 321, duration: 1000, seq: 2 } });
    await request(h.app).post('/api/session/playback-event').send({ deviceId: dev, sessionId: 'sesion-aaaa1111', playbackId: 'pbAAAAAAAA', episodeId: epId, type: 'pause', state: 'paused', position: 330, duration: 1000, seq: 3, profileToken: A }); // beacon: token en el cuerpo

    const sb = await request(h.app).get('/api/profile/state').set(H(B));
    expect(sb.body.favorites.map((f: { seriesId: string }) => f.seriesId)).toEqual([seriesId]);
    expect(sb.body.progress[0]).toMatchObject({ episodeId: epId, position: 330, completed: false, deviceId: 'dispositivo-aaaa1111', seriesName: expect.any(String) });
    expect((await request(h.app).get(`/api/profile/state?rev=${sb.body.rev}`).set(H(B))).body).toEqual({ unchanged: true, rev: sb.body.rev });
    // el otro perfil ve solo lo suyo
    const so = await request(h.app).get('/api/profile/state').set(H(O));
    expect(so.body.favorites).toEqual([]);
    expect(so.body.progress).toEqual([]);
    // el Control Center sabe qué perfil se eligió en cada dispositivo
    expect(h.app.services.profiles.profileOnDevice('dispositivo-aaaa1111')).toMatchObject({ name: 'Mauri' });
    // la telemetría sin token no escribe en ningún perfil
    await request(h.app).post('/api/session/playback-event').send({ deviceId: dev, sessionId: 'sesion-aaaa1111', playbackId: 'pbZZZZZZZZ', episodeId: epId, type: 'play', position: 999, duration: 1000 });
    expect((await request(h.app).get('/api/profile/state').set(H(B))).body.progress[0].position).toBe(330);
    // continuar viendo → acciones por perfil
    expect((await request(h.app).post('/api/profile/progress/action').set(H(B)).send({ episodeId: epId, action: 'watched' })).body.progress.completed).toBe(true);
    expect((await request(h.app).get('/api/profile/state').set(H(O))).body.progress).toEqual([]);
    const hist = await request(h.app).get('/api/profile/history').set(H(B));
    expect(hist.body.history[0]).toMatchObject({ episodeId: epId });
    expect((await request(h.app).delete(`/api/profile/history/${hist.body.history[0].id}`).set(H(O))).status).toBe(404); // no es de ese perfil
  });

  it('PIN por HTTP, archivado con confirmación y límites de importación', async () => {
    const c = await request(h.app).post('/api/profiles').send({ name: 'Privado', avatar: 'ghost', color: '#f87171', pin: '9876' });
    const pid = c.body.profile.id as string;
    expect(c.body.profile).not.toHaveProperty('pin');
    expect((await request(h.app).post(`/api/profiles/${pid}/select`).send({ deviceId: 'dispositivo-dddd4444' })).status).toBe(403);
    const ok = await request(h.app).post(`/api/profiles/${pid}/select`).send({ deviceId: 'dispositivo-dddd4444', pin: '9876' });
    expect(ok.status).toBe(200);
    expect(JSON.stringify(ok.body)).not.toContain('9876');
    expect((await request(h.app).patch(`/api/profiles/${pid}`).send({ name: 'Hack' })).status).toBe(403); // sin token ni PIN
    expect((await request(h.app).patch(`/api/profiles/${pid}`).set('X-NovaPlay-Profile', ok.body.token).send({ name: 'Renombrado' })).status).toBe(200);
    expect((await request(h.app).post(`/api/profiles/${pid}/archive`).set('X-NovaPlay-Profile', ok.body.token).send({})).status).toBe(400); // falta confirmación
    expect((await request(h.app).post(`/api/profiles/${pid}/archive`).set('X-NovaPlay-Profile', ok.body.token).send({ confirm: true })).status).toBe(200);
    expect((await request(h.app).get('/api/profiles')).body.profiles.map((p: { name: string }) => p.name)).not.toContain('Renombrado');
    expect((await request(h.app).get('/api/profile/state').set('X-NovaPlay-Profile', ok.body.token)).status).toBe(401);
  });

  it('importación HTTP: vista previa, confirmación e idempotencia', async () => {
    const c = await request(h.app).post('/api/profiles').send({ name: 'Importa', avatar: 'leaf', color: '#34d399' });
    const t = (await request(h.app).post(`/api/profiles/${c.body.profile.id}/select`).send({ deviceId: 'dispositivo-eeee5555' })).body.token as string;
    const body = { favorites: [seriesId], progress: [{ episodeId: epId, position: 100, duration: 1000, completed: false, updatedAt: Date.now() - 1000 }] };
    const dry = await request(h.app).post('/api/profile/import').set('X-NovaPlay-Profile', t).send(body);
    expect(dry.body).toMatchObject({ applied: false, favorites: { new: 1 }, progress: { new: 1 } });
    expect((await request(h.app).post('/api/profile/import').set('X-NovaPlay-Profile', t).send({ ...body, dryRun: false })).status).toBe(400);
    const real = await request(h.app).post('/api/profile/import').set('X-NovaPlay-Profile', t).send({ ...body, dryRun: false, confirm: true });
    expect(real.body.applied).toBe(true);
    const again = await request(h.app).post('/api/profile/import').set('X-NovaPlay-Profile', t).send({ ...body, dryRun: false, confirm: true });
    expect(again.body.alreadyImported).toBe(true);
  });

  it('Control Center: perfiles protegidos, sin PIN, y sesiones con perfil', async () => {
    expect((await request(h.app).get('/api/admin/profiles')).status).toBe(401);
    await fs.writeFile(h.config.adminFile, JSON.stringify({ hash: await hashPassword('una-contrasena-larga-123') }), { mode: 0o600 });
    const login = await request(h.app).post('/api/admin/auth/login').send({ password: 'una-contrasena-larga-123' });
    const jar = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const list = await request(h.app).get('/api/admin/profiles').set('Cookie', jar);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toMatch(/pin_hash|scrypt/);
    const mauri = list.body.profiles.find((p: { name: string }) => p.name === 'Mauri');
    expect(mauri).toMatchObject({ favorites: 1, progressEntries: 1, historyEntries: expect.any(Number) });
    const sessions = await request(h.app).get('/api/admin/sessions').set('Cookie', jar);
    expect(JSON.stringify(sessions.body)).toContain('Mauri');
    const priv = list.body.profiles.find((p: { archivedAt: number | null }) => p.archivedAt);
    expect((await request(h.app).post(`/api/admin/profiles/${priv.id}/restore`).set('Cookie', jar).set('X-CSRF-Token', login.body.csrfToken)).status).toBe(200);
  });
});

describe('perfiles: copias de seguridad', () => {
  it('una copia de la base conserva perfiles, favoritos, progreso e historial, con IDs intactos y sin PIN en claro', async () => {
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'np-restore-'));
    const db = new Db(path.join(dir, 'origen.db'));
    const svc = new ProfileService({ db, now: () => clock, seriesExists: () => true, lookupEpisode: (id) => EPS[id] ?? null });
    const p = await svc.create({ name: 'Copia', ...look, pin: '5937' });
    const { token } = await svc.select(p.id, '5937', DEV_A, 'ip1');
    const ctx = svc.authenticate(token)!;
    svc.addFavorite(p.id, 's1');
    svc.recordProgress(ctx, ev({ playbackId: 'pbCopia01', type: 'pause', state: 'paused', position: 120 }));
    try {
      const file = path.join(dir, 'copia.db');
      db.backupTo(file);
      const restored = new Db(file);
      const svc2 = new ProfileService({ db: restored, now: () => clock, seriesExists: () => true, lookupEpisode: (id) => EPS[id] ?? null });
      expect(svc2.list().map((x) => x.id)).toEqual([p.id]);
      const ctx2 = svc2.authenticate(token); // el token (solo su hash está en la base) sigue siendo válido
      expect(ctx2?.profileId).toBe(p.id);
      const st = svc2.state(p.id);
      expect(st.favorites.map((f) => f.seriesId)).toEqual(['s1']);
      expect(st.progress[0]).toMatchObject({ episodeId: 'e1', position: 120 });
      const raw = JSON.stringify(restored.all('SELECT * FROM profiles'));
      expect(raw).not.toContain('5937');
      expect(raw).toContain('scrypt$');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
