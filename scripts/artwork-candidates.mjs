#!/usr/bin/env node
/**
 * Candidatos de carátula + hoja de contactos para REVISIÓN VISUAL (Fase 6). Solo escribe en data/generated-artwork/<id>/candidates/
 * (lo mismo que "Buscar candidatos" del Artwork Studio). No cambia poster/backdrop ni toca media/.
 *
 *   node scripts/artwork-candidates.mjs "<serie>" [--limit 12] [--out <carpeta>]   -> candidatos + hoja de contactos (sheet.jpg)
 *   node scripts/artwork-candidates.mjs "<serie>" --apply c05 [--kind poster|backdrop] [--focus 0.5] [--lock]
 *        aplica el candidato (archiva la versión anterior, origen admin-selected, opcionalmente bloquea)
 * Requiere `npm run build` (usa backend/dist) y el servidor en marcha solo para resolver el ID (o --id).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const query = process.argv[2];
if (!query || query.startsWith('--')) { console.error('Uso: artwork-candidates.mjs "<serie>" [--limit N] [--apply cNN [--kind poster|backdrop] [--focus 0-1] [--lock]]'); process.exit(1); }

const imp = (p) => import(pathToFileURL(path.join(root, 'backend/dist', p)).href);
const { locateTools } = await imp('media/tools.js');
const { GeneratedStore } = await imp('library/artwork/GeneratedStore.js');
const { FrameArtworkService } = await imp('library/artwork/FrameArtworkService.js');
const { default: sharp } = await import('sharp');
const tools = await locateTools();
if (!tools) { console.error('FFmpeg no disponible'); process.exit(1); }

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const mediaDir = path.join(root, 'media/serie');
const folders = fs.readdirSync(mediaDir).filter((f) => norm(f).includes(norm(query)));
if (folders.length !== 1) { console.error(`Coincidencias para "${query}": ${folders.join(', ') || 'ninguna'}`); process.exit(1); }
const folder = folders[0];
let id = arg('--id');
let name = folder;
if (!id) {
  const port = process.env.PORT ?? 3000;
  const list = await (await fetch(`http://localhost:${port}/api/series`)).json();
  const arr = list.series ?? list;
  const m = arr.filter((s) => norm(s.name) === norm(folder) || norm(s.name).includes(norm(query)));
  if (m.length !== 1) { console.error('No se pudo resolver el ID; usa --id'); process.exit(1); }
  id = m[0].id; name = m[0].name;
}

const { run } = await imp('media/tools.js');
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/^S(\d\d)E(\d+)\.(mp4|mkv|avi|mpg|mpeg|m4v|webm|mov|ts|wmv|flv)$/i.test(e.name) && fs.statSync(p).size > 0) { const [, s, n] = /^S(\d\d)E(\d+)/i.exec(e.name); files.push({ absPath: p, season: +s, number: +n, duration: null }); } } };
walk(path.join(mediaDir, folder));
files.sort((a, b) => a.season - b.season || a.number - b.number);
for (const f of files.filter((x, i) => i % Math.max(1, Math.floor(files.length / 14)) === 0 || i === files.length - 1)) {
  try { f.duration = parseFloat((await run(tools.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f.absPath], { timeoutMs: 20000 })).toString()) || null; } catch { /* sin duración */ }
}
const eps = files.filter((f) => f.duration);

const store = new GeneratedStore(path.join(root, 'data/generated-artwork'));
const svc = new FrameArtworkService(store, tools, () => undefined);

const applyId = arg('--apply');
if (applyId) {
  const kind = arg('--kind', 'poster');
  const raw = JSON.parse(fs.readFileSync(path.join(store.candidatesDir(id), 'candidates.json'), 'utf8'));
  const item = raw.items.find((c) => c.id === applyId);
  if (!item) { console.error('Candidato inexistente; genera primero.'); process.exit(1); }
  const cur = store.readMeta(id)?.origin?.[kind];
  if (cur?.locked) { console.error(`El ${kind} está bloqueado; desbloquéalo antes.`); process.exit(1); }
  const focus = arg('--focus');
  await svc.applyCandidate(id, name, item, kind, focus === undefined ? undefined : Number(focus));
  if (process.argv.includes('--lock')) {
    const meta = store.readMeta(id); meta.origin[kind] = { ...meta.origin[kind], approved: true, locked: true }; await store.writeMeta(id, meta);
  }
  console.log(`✓ ${name}: ${kind} ← ${applyId} (S${item.season}E${item.episode} @${item.seconds}s); anterior archivada en history/`);
  process.exit(0);
}

const limit = Number(arg('--limit', 12));
const items = await svc.candidates(id, eps, limit);
const dir = store.candidatesDir(id);
const W = 320, H = 180, cols = 4, rows = Math.ceil(items.length / cols);
const tiles = [];
for (const [i, c] of items.entries()) {
  const img = await sharp(path.join(dir, `${c.id}.jpg`)).resize(W, H, { fit: 'cover' }).toBuffer();
  const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="0" y="0" width="150" height="24" fill="#000" fill-opacity=".7"/><text x="6" y="17" font-family="Helvetica,Arial" font-size="14" fill="#fff">${c.id}  S${c.season}E${c.episode} ${c.seconds}s</text></svg>`);
  tiles.push({ input: await sharp(img).composite([{ input: label }]).toBuffer(), left: (i % cols) * (W + 6), top: Math.floor(i / cols) * (H + 6) });
}
const out = arg('--out', path.join(dir, 'sheet.jpg'));
await sharp({ create: { width: cols * (W + 6), height: rows * (H + 6), channels: 3, background: '#111' } }).composite(tiles).jpeg({ quality: 82 }).toFile(out);
console.log(`✓ ${name} (${id}): ${items.length} candidatos en ${dir}\n  hoja de contactos: ${out}`);
