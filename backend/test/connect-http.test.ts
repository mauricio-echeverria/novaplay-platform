import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, makeTempLibrary } from './helpers.js';

describe('Connect: API HTTP (autorización, Origin, entrega única)', () => {
  let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
  let h: Awaited<ReturnType<typeof makeApp>>;
  let pid = '';
  let ptoken = '';
  beforeAll(async () => {
    ctx = await makeTempLibrary({ 'Serie X/Season 01/S01E01.mp4': Buffer.alloc(2048, 1) });
    h = await makeApp(ctx.mediaRoot);
    pid = (await request(h.app).post('/api/profiles').send({ name: 'Ana', avatar: 'bolt', color: '#a78bfa' })).body.profile.id;
    ptoken = (await request(h.app).post(`/api/profiles/${pid}/select`).send({ deviceId: 'telefono-aaaa1111' })).body.token;
  });
  afterAll(async () => { h.app.services.stop(); await ctx.cleanup(); });

  it('flujo completo por HTTP: start → lookup → approve → el TV recibe la credencial una vez y la usa', async () => {
    const start = (await request(h.app).post('/api/connect/pair/start').set('User-Agent', 'SMART-TV Tizen').send({})).body;
    expect(start.code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(start)).not.toContain(ptoken);
    const found = await request(h.app).post('/api/connect/pair/lookup').send({ code: start.code });
    expect(found.status).toBe(200);
    expect(found.body.kind).toBe('tv');
    // sin sesión de perfil no se puede aprobar
    expect((await request(h.app).post(`/api/connect/pair/${start.id}/approve`).send({ confirm: true })).status).toBe(401);
    // sin confirmación explícita tampoco
    expect((await request(h.app).post(`/api/connect/pair/${start.id}/approve`).set('X-NovaPlay-Profile', ptoken).send({})).status).toBe(400);
    expect((await request(h.app).post(`/api/connect/pair/${start.id}/approve`).set('X-NovaPlay-Profile', ptoken).send({ confirm: true, name: 'Sala' })).status).toBe(200);
    const st = await request(h.app).get(`/api/connect/pair/${start.id}/status`).set('X-NovaPlay-Poll', start.pollSecret);
    expect(st.body.status).toBe('connected');
    const { deviceToken } = st.body.grant;
    expect((await request(h.app).get(`/api/connect/pair/${start.id}/status`).set('X-NovaPlay-Poll', start.pollSecret)).body.grant).toBeUndefined();
    expect((await request(h.app).get(`/api/connect/pair/${start.id}/status`)).status).toBe(403); // sin secreto del TV
    // el token de dispositivo sirve para el ticket del TV; uno de perfil ajeno no
    expect((await request(h.app).post('/api/connect/ticket').set('X-NovaPlay-Device', deviceToken).send({})).status).toBe(200);
    expect((await request(h.app).post('/api/connect/ticket').set('X-NovaPlay-Device', 'x'.repeat(40)).send({})).status).toBe(401);
    // listado y revocación inmediata
    const list = await request(h.app).get('/api/connect/devices').set('X-NovaPlay-Profile', ptoken);
    expect(list.body.devices).toHaveLength(1);
    expect((await request(h.app).delete(`/api/connect/devices/${list.body.devices[0].id}`).set('X-NovaPlay-Profile', ptoken)).status).toBe(200);
    expect((await request(h.app).post('/api/connect/ticket').set('X-NovaPlay-Device', deviceToken).send({})).status).toBe(401);
  });

  it('rechaza Origin ajeno en peticiones con efectos', async () => {
    const r = await request(h.app).post('/api/connect/pair/start').set('Origin', 'http://evil.example').send({});
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('BAD_ORIGIN');
  });

  it('comandos: valida el cuerpo y exige sesión de perfil', async () => {
    expect((await request(h.app).post('/api/connect/devices/pd0123456789abcdef/command').send({})).status).toBe(401);
    expect((await request(h.app).post('/api/connect/devices/pd0123456789abcdef/command').set('X-NovaPlay-Profile', ptoken).send({ cmdId: 'abcdefgh', type: 'play' })).status).toBe(404);
    expect((await request(h.app).post('/api/connect/devices/not-valid/command').set('X-NovaPlay-Profile', ptoken).send({})).status).toBe(400);
  });

  it('Control Center: la sección exige sesión de administrador', async () => {
    expect((await request(h.app).get('/api/admin/connect')).status).toBe(401);
  });
});
