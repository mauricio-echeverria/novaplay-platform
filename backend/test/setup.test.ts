import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isLoopback } from '../src/routes/setup.js';
import { makeApp, makeTempLibrary } from './helpers.js';

const PW = 'una-contrasena-larga-123';

describe('Asistente de primera instalación', () => {
  describe('instalación nueva (base y biblioteca vacías)', () => {
    let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
    let h: Awaited<ReturnType<typeof makeApp>>;
    beforeAll(async () => {
      ctx = await makeTempLibrary({});
      h = await makeApp(ctx.mediaRoot);
    });
    afterAll(async () => {
      h.app.services.stop();
      await ctx.cleanup();
    });

    it('se activa y muestra las direcciones de acceso', async () => {
      const res = await request(h.app).get('/api/setup/status');
      expect(res.body.needed).toBe(true);
      expect(res.body.adminConfigured).toBe(false);
      expect(res.body.urls[0]).toMatch(/^http:\/\/localhost:\d+$/);
      expect(res.body.tmdbConfigured).toBe(false);
    });

    it('rechaza contraseñas débiles', async () => {
      const res = await request(h.app).post('/api/setup/admin').send({ password: 'corta' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('WEAK_PASSWORD');
    });

    it('crea el acceso administrativo una sola vez y sigue activo hasta crear un perfil', async () => {
      const created = await request(h.app).post('/api/setup/admin').send({ password: PW });
      expect(created.status).toBe(201);
      const again = await request(h.app).post('/api/setup/admin').send({ password: PW });
      expect(again.status).toBe(409);
      const status = await request(h.app).get('/api/setup/status');
      expect(status.body.needed).toBe(true);
      expect(status.body.adminConfigured).toBe(true);
    });

    it('desaparece al crear el primer perfil', async () => {
      const profile = await request(h.app).post('/api/profiles').send({ name: 'Perfil de ejemplo', avatar: 'nova', color: '#7c3aed' });
      expect(profile.status).toBe(201);
      const status = await request(h.app).get('/api/setup/status');
      expect(status.body).toEqual({ needed: false });
    });
  });

  describe('instalación existente', () => {
    let ctx: Awaited<ReturnType<typeof makeTempLibrary>>;
    let h: Awaited<ReturnType<typeof makeApp>>;
    beforeAll(async () => {
      ctx = await makeTempLibrary({ 'Serie X/Season 01/S01E01.mp4': 'aa' });
      h = await makeApp(ctx.mediaRoot);
    });
    afterAll(async () => {
      h.app.services.stop();
      await ctx.cleanup();
    });

    it('nunca se activa con catálogo existente y no permite crear acceso', async () => {
      const status = await request(h.app).get('/api/setup/status');
      expect(status.body).toEqual({ needed: false });
      const res = await request(h.app).post('/api/setup/admin').send({ password: PW });
      expect(res.status).toBe(409);
    });
  });

  it('solo acepta peticiones desde el propio equipo', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('192.168.1.20')).toBe(false);
    expect(isLoopback(undefined)).toBe(false);
  });
});
