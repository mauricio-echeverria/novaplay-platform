#!/usr/bin/env node
/**
 * organize-movies.mjs — organiza media/peliculas en «Título (Año)/movie.ext» de forma segura.
 *
 *   node scripts/organize-movies.mjs                                inventario + simulación (por defecto, no toca nada)
 *   node scripts/organize-movies.mjs --movie "<archivo>=<Título (Año)>" ...   fija el nombre de carpeta de un archivo suelto
 *   node scripts/organize-movies.mjs --hash                         calcula SHA-256 (inventario guardado en data/reorg/inventory/)
 *   node scripts/organize-movies.mjs --apply                        aplica; verifica tamaño y SHA-256 tras mover
 *   node scripts/organize-movies.mjs --revert <manifiesto.json> [--apply]
 *
 * Reglas: solo archivos sueltos en la raíz (las carpetas ya organizadas no se tocan); nunca borra, nunca sobrescribe,
 * no convierte formatos (misma extensión), mueve junto al vídeo sus subtítulos `<nombre>*.srt|ass|vtt`; aborta antes de
 * mover nada si hay conflictos. Tráilers/muestras (trailer, teaser, sample) se omiten. El ID de la película no cambia
 * (se deriva del título sin año), así que favoritos, historial y progreso se conservan. Manifiesto: data/reorg/movies-*.json
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEO = /\.(mp4|m4v|mkv|avi|webm|mov|wmv|flv|ts|m2ts|mpg|mpeg)$/i;
const SUB = /\.(srt|ass|ssa|vtt)$/i;
const EXTRA = /(?:^|[\s._\-[(])(?:trailer|tr[áa]iler|teaser|sample|muestra)(?:$|[\s._\-\])])/i;
const nfc = (s) => s.normalize('NFC');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const values = (f) => args.flatMap((a, i) => (a === f ? [args[i + 1] ?? ''] : []));
const dir = path.resolve(process.env.MOVIES_ROOT || path.join(ROOT, 'media', 'peliculas'));
const apply = flag('--apply');
const hash = flag('--hash') || apply;
const sha = (f) => new Promise((res, rej) => { const h = createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const safeName = (s) => nfc(s).replace(/[\/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();

async function revert(manifestPath) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const mv of m.moves.slice().reverse()) {
    const from = path.join(dir, mv.to), to = path.join(dir, mv.from);
    if (!fs.existsSync(from)) { console.log(`✗ no existe ${mv.to}`); continue; }
    if (fs.existsSync(to)) { console.log(`✗ destino ocupado ${mv.from}`); continue; }
    console.log(`${apply ? '↩' : '·'} ${mv.to} -> ${mv.from}`);
    if (apply) { fs.renameSync(from, to); if ((await sha(to)) !== mv.sha256) throw new Error(`SHA-256 distinto al revertir ${mv.from}`); }
  }
  if (!apply) console.log('(simulación) añade --apply para revertir.');
}

async function main() {
  if (flag('--revert')) return revert(path.resolve(values('--revert')[0]));
  if (!fs.existsSync(dir)) { console.error(`No existe ${dir}`); process.exit(2); }
  const names = new Map(values('--movie').map((v) => { const i = v.lastIndexOf('='); return [nfc(v.slice(0, i)), safeName(v.slice(i + 1))]; }));
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'));
  const files = entries.filter((e) => e.isFile() && VIDEO.test(e.name)).map((e) => nfc(e.name)).sort();
  const folders = entries.filter((e) => e.isDirectory()).map((e) => nfc(e.name));
  console.log(`Inventario de ${path.relative(ROOT, dir)}: ${files.length} archivo(s) suelto(s), ${folders.length} carpeta(s) ya organizadas.`);
  const plan = [], problems = [], inventory = [];
  for (const f of files) {
    const abs = path.join(dir, f);
    const st = fs.statSync(abs);
    const rec = { file: f, size: st.size, sha256: hash ? await sha(abs) : undefined };
    inventory.push(rec);
    if (EXTRA.test(f)) { console.log(`  · omitido (tráiler/muestra): ${f}`); continue; }
    if (st.size === 0) { problems.push(`Archivo vacío (0 bytes): ${f}`); continue; }
    const stem = nfc(path.basename(f, path.extname(f)));
    const folder = names.get(f) ?? safeName(stem);
    if (!/\((?:19|20)\d{2}\)$/.test(folder)) console.log(`  ! «${folder}» no lleva año: indícalo con --movie "${f}=Título (AAAA)" (el ID no cambia al añadirlo).`);
    const ext = path.extname(f).toLowerCase();
    const to = `${folder}/movie${ext}`;
    const subs = fs.readdirSync(dir).map(nfc).filter((n) => SUB.test(n) && n.startsWith(stem)).map((n) => ({ from: n, to: `${folder}/movie${n.slice(stem.length)}` }));
    plan.push({ from: f, to, size: st.size, sha256: rec.sha256, subs });
  }
  const seen = new Set();
  for (const p of plan) {
    for (const t of [p.to, ...p.subs.map((s) => s.to)]) {
      if (seen.has(t.toLowerCase())) problems.push(`Dos orígenes para el mismo destino: ${t}`);
      seen.add(t.toLowerCase());
      if (fs.existsSync(path.join(dir, t))) problems.push(`Destino ocupado (no se sobrescribe): ${t}`);
    }
  }
  if (hash) {
    const inv = path.join(ROOT, 'data', 'reorg', 'inventory');
    fs.mkdirSync(inv, { recursive: true });
    fs.writeFileSync(path.join(inv, `movies-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify({ dir: path.relative(ROOT, dir), inventory }, null, 2));
  }
  for (const p of plan) console.log(`  → ${p.from}  ->  ${p.to}${p.subs.length ? `  (+${p.subs.length} subtítulo/s)` : ''}${p.sha256 ? `\n      sha256 ${p.sha256}` : ''}`);
  if (problems.length) { console.log('\nProblemas (no se mueve nada):'); problems.forEach((x) => console.log('  ✗ ' + x)); process.exit(1); }
  if (!plan.length) { console.log('\nNada que organizar.'); return; }
  if (!apply) { console.log(`\n(simulación) ${plan.length} película(s) por mover. Añade --apply para ejecutar.`); return; }
  const moves = [];
  for (const p of plan) {
    fs.mkdirSync(path.join(dir, path.dirname(p.to)), { recursive: true });
    fs.renameSync(path.join(dir, p.from), path.join(dir, p.to));
    const after = await sha(path.join(dir, p.to));
    if (after !== p.sha256 || fs.statSync(path.join(dir, p.to)).size !== p.size) throw new Error(`Verificación fallida: ${p.to}`);
    moves.push({ from: p.from, to: p.to, size: p.size, sha256: p.sha256, verified: true });
    for (const s of p.subs) { fs.renameSync(path.join(dir, s.from), path.join(dir, s.to)); moves.push({ from: s.from, to: s.to, sha256: await sha(path.join(dir, s.to)), verified: true }); }
  }
  const out = path.join(ROOT, 'data', 'reorg', `movies-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ kind: 'movies', appliedAt: new Date().toISOString(), moves }, null, 2));
  console.log(`\n✓ ${plan.length} película(s) movidas y verificadas (SHA-256). Manifiesto: ${path.relative(ROOT, out)}`);
}
main().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
