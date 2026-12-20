import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { ArtworkResolver, hasImageSignature, normalizeKey } from '../src/library/artwork/ArtworkResolver.js';
import { renderPosterSvg } from '../src/library/artwork/GeneratedArtworkService.js';
import { BACKDROP, JPEG, LANDSCAPE, LOGO, PNG, WEBP, makeApp, makeImage, makeTempLibrary } from './helpers.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function lib(files: Record<string, string | Buffer>) {
  const l = await makeTempLibrary(files);
  cleanups.push(l.cleanup);
  return l;
}
const names = (p?: { path: string }) => (p ? path.basename(p.path) : undefined);
const resolve = (dir: string, series = 'Serie') => new ArtworkResolver().resolve(dir, [series]);

describe('ArtworkResolver — poster', () => {
  it('usa <nombre-de-la-serie>.jpg (caso Log Horizon)', async () => {
    const l = await lib({ 'Log Horizon/Log Horizon.jpg': JPEG, 'Log Horizon/S01E01.mp4': 'x' });
    const r = await resolve(path.join(l.mediaRoot, 'Log Horizon'), 'Log Horizon');
    expect(names(r.poster)).toBe('Log Horizon.jpg');
    expect(r.backdrop).toBeUndefined();
  });

  it('respeta la prioridad poster > cover > folder > nombre de serie', async () => {
    const order = ['poster.jpg', 'poster.png', 'cover.jpg', 'cover.png', 'folder.jpg', 'folder.png', 'Mi Serie.jpg', 'Mi Serie.png'];
    const files: Record<string, Buffer> = {};
    for (const f of order) files[`Mi Serie/${f}`] = f.endsWith('png') ? PNG : JPEG;
    const l = await lib(files);
    const dir = path.join(l.mediaRoot, 'Mi Serie');
    for (const expected of order) {
      expect(names((await resolve(dir, 'Mi Serie')).poster)).toBe(expected);
      await fs.rm(path.join(dir, expected));
    }
    expect((await resolve(dir, 'Mi Serie')).poster).toBeUndefined();
  });

  it('es insensible a mayúsculas, espacios, acentos y separadores', async () => {
    const l = await lib({ 'Él Último/POSTER.JPG': JPEG });
    expect(names((await resolve(path.join(l.mediaRoot, 'Él Último'), 'Él Último')).poster)).toBe('POSTER.JPG');

    const l2 = await lib({ 'Log Horizon/log_horizon.png': PNG });
    expect(names((await resolve(path.join(l2.mediaRoot, 'Log Horizon'), 'Log Horizon')).poster)).toBe('log_horizon.png');

    const l3 = await lib({ 'Dark/Dark - Poster.jpeg': JPEG });
    expect(names((await resolve(path.join(l3.mediaRoot, 'Dark'), 'Dark')).poster)).toBe('Dark - Poster.jpeg');
  });

  it('acepta .jpg .jpeg .png .webp', async () => {
    for (const [f, buf] of [['poster.jpeg', JPEG], ['poster.webp', WEBP], ['poster.png', PNG]] as const) {
      const l = await lib({ [`S/${f}`]: buf });
      expect(names((await resolve(path.join(l.mediaRoot, 'S'))).poster)).toBe(f);
    }
  });

  it('no confunde series con nombres parecidos', async () => {
    const l = await lib({ 'Dark/Darkness.jpg': JPEG });
    expect((await resolve(path.join(l.mediaRoot, 'Dark'), 'Dark')).poster).toBeUndefined();
  });

  it('ignora imágenes falsas (extensión .jpg con contenido que no es imagen) y vacías', async () => {
    const l = await lib({ 'S/poster.jpg': 'esto no es una imagen', 'S/cover.png': '', 'S/folder.jpg': JPEG });
    expect(names((await resolve(path.join(l.mediaRoot, 'S'))).poster)).toBe('folder.jpg');
  });

  it('solo mira la carpeta raíz de la serie, no las subcarpetas', async () => {
    const l = await lib({ 'S/Temporada 01/poster.jpg': JPEG });
    expect((await resolve(path.join(l.mediaRoot, 'S'))).poster).toBeUndefined();
  });

  it('no sigue enlaces simbólicos', async () => {
    const l = await lib({ 'S/real.jpg': JPEG });
    await fs.writeFile(path.join(l.root, 'externa.jpg'), JPEG);
    await fs.symlink(path.join(l.root, 'externa.jpg'), path.join(l.mediaRoot, 'S/poster.jpg'));
    expect((await resolve(path.join(l.mediaRoot, 'S'))).poster).toBeUndefined();
  });

  it('una carpeta inexistente no falla', async () => {
    expect((await resolve('/ruta/que/no/existe')).poster).toBeUndefined();
  });
});

describe('ArtworkResolver — validación de contenido', () => {
  it('rechaza una portada apaisada como poster (DVD 1618x1081) y lo informa', async () => {
    const l = await lib({ 'S/poster.jpg': LANDSCAPE });
    const r = await resolve(path.join(l.mediaRoot, 'S'));
    expect(r.poster).toBeUndefined();
    expect(r.rejected.map((x) => x.file)).toContain('poster.jpg');
  });
  it('rechaza un backdrop vertical y acepta logo PNG', async () => {
    const l = await lib({ 'S/backdrop.jpg': JPEG, 'S/logo.png': LOGO });
    const r = await resolve(path.join(l.mediaRoot, 'S'));
    expect(r.backdrop).toBeUndefined();
    expect(r.logo?.path).toMatch(/logo\.png$/);
  });
  it('rechaza imágenes diminutas', async () => {
    const l = await lib({ 'S/poster.jpg': await makeImage(50, 75) });
    expect((await resolve(path.join(l.mediaRoot, 'S'))).poster).toBeUndefined();
  });
});

describe('ArtworkResolver — backdrop', () => {
  it('respeta la prioridad backdrop > banner > fanart', async () => {
    const order = ['backdrop.jpg', 'backdrop.png', 'banner.jpg', 'banner.png', 'fanart.jpg', 'fanart.png'];
    const files: Record<string, Buffer> = {};
    const bdPng = await makeImage(1280, 720, 'png');
    for (const f of order) files[`S/${f}`] = f.endsWith('png') ? bdPng : BACKDROP;
    const l = await lib(files);
    const dir = path.join(l.mediaRoot, 'S');
    for (const expected of order) {
      expect(names((await resolve(dir)).backdrop)).toBe(expected);
      await fs.rm(path.join(dir, expected));
    }
    expect((await resolve(dir)).backdrop).toBeUndefined();
  });

  it('poster y backdrop se resuelven de forma independiente', async () => {
    const l = await lib({ 'S/Poster.PNG': PNG, 'S/FANART.webp': await makeImage(1280, 720, 'webp') });
    const r = await resolve(path.join(l.mediaRoot, 'S'));
    expect(names(r.poster)).toBe('Poster.PNG');
    expect(names(r.backdrop)).toBe('FANART.webp');
  });
});

describe('utilidades', () => {
  it('normalizeKey', () => {
    expect(normalizeKey('Log_Horizon (2013)')).toBe('loghorizon2013');
    expect(normalizeKey('Él Último Día')).toBe('elultimodia');
  });
  it('hasImageSignature', () => {
    expect(hasImageSignature(JPEG)).toBe(true);
    expect(hasImageSignature(PNG)).toBe(true);
    expect(hasImageSignature(WEBP)).toBe(true);
    expect(hasImageSignature(Buffer.from('<svg onload=alert(1)>'))).toBe(false);
    expect(hasImageSignature(Buffer.alloc(0))).toBe(false);
  });
});

describe('poster generado', () => {
  it('SVG 2:3 con el nombre, escapado y sin recursos externos', () => {
    const svg = renderPosterSvg('A&B <x> "q"');
    expect(svg).toContain('viewBox="0 0 600 900"');
    expect(svg).toContain('A&amp;B');
    expect(svg).toContain('&lt;x&gt;');
    expect(svg).toContain('&quot;q&quot;');
    expect(svg).not.toMatch(/<script|<x>|href=|url\(https?:/i);
    expect(renderPosterSvg('A')).toBe(renderPosterSvg('A')); // determinista
  });
});

describe('integración con la biblioteca y la API', () => {
  it('usa el poster local de "Log Horizon" y lo sirve por la API', async () => {
    const l = await lib({ 'Log Horizon/Log Horizon.jpg': JPEG, 'Log Horizon/Log Horizon 1.mp4': 'x' });
    const { app } = await makeApp(l.mediaRoot);
    const { body } = await request(app).get('/api/series').expect(200);
    const s = body.series[0];
    expect(s).toMatchObject({ name: 'Log Horizon', hasCustomPoster: true, hasCustomBackdrop: false, artworkSource: 'local', backdropUrl: null });
    expect(s.posterUrl).toMatch(/^\/api\/series\/[a-f0-9]{12}\/poster\?v=/);
    const img = await request(app).get(s.posterUrl).buffer(true).parse((r, cb) => {
      const c: Buffer[] = [];
      r.on('data', (d: Buffer) => c.push(d));
      r.on('end', () => cb(null, Buffer.concat(c)));
    }).expect(200);
    expect(img.headers['content-type']).toMatch(/image\/jpeg/);
    expect(Buffer.compare(img.body, JPEG)).toBe(0);
  });

  it('genera un poster para una serie sin imagen, lo guarda y lo sirve', async () => {
    const l = await lib({ 'Sin Imagen/S01E01.mp4': 'x' });
    const { app, config } = await makeApp(l.mediaRoot);
    const { body } = await request(app).get('/api/series').expect(200);
    const s = body.series[0];
    expect(s).toMatchObject({ hasCustomPoster: false, artworkSource: 'generated' });
    expect(s.posterUrl).toMatch(/poster\?v=g[a-f0-9]{8}$/);
    const saved = await fs.readdir(config.generatedArtworkDir);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatch(/^[a-f0-9]{12}$/);
    expect(await fs.readdir(path.join(config.generatedArtworkDir, saved[0]!))).toContain('poster.svg');
    const res = await request(app).get(s.posterUrl).buffer(true).parse((r, cb) => {
      const c: Buffer[] = [];
      r.on('data', (d: Buffer) => c.push(d));
      r.on('end', () => cb(null, Buffer.concat(c)));
    }).expect(200);
    expect(res.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    const svg = (res.body as Buffer).toString('utf8');
    expect(svg).toContain('aria-label="Sin Imagen"');
    expect(JSON.stringify(body)).not.toContain(l.root);
  });

  it('URLs estables entre refrescos; no regenera ni reescribe el SVG', async () => {
    const l = await lib({ 'A/S01E01.mp4': 'x', 'B/S01E01.mp4': 'x', 'B/poster.jpg': JPEG });
    const { app, library, config } = await makeApp(l.mediaRoot);
    const before = (await request(app).get('/api/series')).body.series.map((s: { posterUrl: string }) => s.posterUrl);
    const svgPath = path.join(config.generatedArtworkDir, (await fs.readdir(config.generatedArtworkDir))[0]!);
    const mtime = (await fs.stat(svgPath)).mtimeMs;
    await library.refresh();
    await library.refresh();
    const after = (await request(app).get('/api/series')).body.series.map((s: { posterUrl: string }) => s.posterUrl);
    expect(after).toEqual(before);
    expect((await fs.stat(svgPath)).mtimeMs).toBe(mtime);
  });

  it('un asset local nuevo o modificado cambia la URL y reemplaza al generado', async () => {
    const l = await lib({ 'S/S01E01.mp4': 'x' });
    const { app, library, config } = await makeApp(l.mediaRoot);
    const gen = (await request(app).get('/api/series')).body.series[0];
    expect(gen.artworkSource).toBe('generated');

    await fs.writeFile(path.join(l.mediaRoot, 'S/poster.jpg'), JPEG);
    const changes = await library.refresh();
    expect(changes.episodesAdded).toBe(0);
    const local = (await request(app).get('/api/series')).body.series[0];
    expect(local).toMatchObject({ artworkSource: 'local', hasCustomPoster: true });
    expect(local.posterUrl).not.toBe(gen.posterUrl);
    const dir = path.join(config.generatedArtworkDir, gen.id);
    expect(await fs.readdir(dir).catch(() => [])).not.toContain('poster.svg'); // SVG obsoleto eliminado

    await fs.writeFile(path.join(l.mediaRoot, 'S/poster.jpg'), Buffer.concat([JPEG, Buffer.alloc(100)]));
    await library.refresh();
    const modified = (await request(app).get('/api/series')).body.series[0];
    expect(modified.posterUrl).not.toBe(local.posterUrl);
  });

  it('elimina el SVG de una serie que desaparece', async () => {
    const l = await lib({ 'Temporal/S01E01.mp4': 'x' });
    const { library, config } = await makeApp(l.mediaRoot);
    expect(await fs.readdir(config.generatedArtworkDir)).toHaveLength(1);
    await fs.rm(path.join(l.mediaRoot, 'Temporal'), { recursive: true });
    await library.refresh();
    expect(await fs.readdir(config.generatedArtworkDir)).toHaveLength(0);
  });

  it('regenera el SVG si fue borrado a mano con el servidor en marcha', async () => {
    const l = await lib({ 'S/S01E01.mp4': 'x' });
    const { app, library, config } = await makeApp(l.mediaRoot);
    const url = (await request(app).get('/api/series')).body.series[0].posterUrl;
    await fs.rm(config.generatedArtworkDir, { recursive: true });
    await request(app).get(url).expect(404); // entre medias: 404 limpio, sin romper
    await library.refresh();
    const again = (await request(app).get('/api/series')).body.series[0].posterUrl;
    expect(again).toBe(url); // misma URL estable
    await request(app).get(again).expect(200);
  });

  it('no modifica los archivos originales', async () => {
    const l = await lib({ 'S/S01E01.mp4': 'video', 'S/poster.jpg': JPEG });
    const before = await Promise.all(['S/S01E01.mp4', 'S/poster.jpg'].map((f) => fs.stat(path.join(l.mediaRoot, f))));
    await makeApp(l.mediaRoot);
    const after = await Promise.all(['S/S01E01.mp4', 'S/poster.jpg'].map((f) => fs.stat(path.join(l.mediaRoot, f))));
    expect(after.map((s) => s.mtimeMs)).toEqual(before.map((s) => s.mtimeMs));
    expect((await fs.readdir(path.join(l.mediaRoot, 'S'))).sort()).toEqual(['S01E01.mp4', 'poster.jpg']);
  });
});

describe('rutas inválidas / seguridad', () => {
  it('IDs mal formados, inexistentes o con traversal no sirven archivos', async () => {
    const l = await lib({ 'S/S01E01.mp4': 'x', 'S/poster.jpg': JPEG });
    const { app } = await makeApp(l.mediaRoot);
    for (const bad of ['..', '..%2F..%2Fetc', 'zzz', '000000000000']) {
      const r = await request(app).get(`/api/series/${bad}/poster`);
      expect([400, 404]).toContain(r.status);
    }
  });

  it('un poster reemplazado por un symlink hacia fuera de MEDIA_ROOT tras el escaneo se rechaza', async () => {
    const l = await lib({ 'S/S01E01.mp4': 'x', 'S/poster.jpg': JPEG });
    await fs.writeFile(path.join(l.root, 'secreto.jpg'), 'SECRETO');
    const { app } = await makeApp(l.mediaRoot);
    const url = (await request(app).get('/api/series')).body.series[0].posterUrl;
    await fs.rm(path.join(l.mediaRoot, 'S/poster.jpg'));
    await fs.symlink(path.join(l.root, 'secreto.jpg'), path.join(l.mediaRoot, 'S/poster.jpg'));
    const r = await request(app).get(url);
    expect(r.status).toBe(403);
    expect(r.text).not.toContain('SECRETO');
  });
});

describe('titleFont', () => {
  it('el trazado nunca contiene NaN (regresión: kerning de la fuente cortaba "LOG HORIZON")', async () => {
    const { textPath } = await import('../src/media/titleFont.js');
    for (const t of ['LOG HORIZON', 'HORIZON', 'ÁÉÍÓÚ ÑANDÚ', 'THE WITCHER', 'ATTACK ON TITAN']) {
      expect(textPath(t, 10, 200, 200)).not.toMatch(/NaN|undefined/);
    }
  });
});
