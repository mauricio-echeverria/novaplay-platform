#!/usr/bin/env node
/**
 * recover-empty.mjs — reemplaza archivos de vídeo VACÍOS (0 bytes) de una serie por copias válidas que TÚ aportas.
 *
 *   node scripts/recover-empty.mjs <serie> <carpeta-con-copias>            simulación (por defecto)
 *   node scripts/recover-empty.mjs <serie> <carpeta-con-copias> --apply    aplica
 *
 * Reglas: nunca descarga nada; nunca toca la carpeta de origen; solo reemplaza archivos de 0 bytes (jamás uno con contenido);
 * empareja por SxxEyy (nombre del vídeo vacío) con "S01E01", "1x01" o " - 01 " en la copia; valida cada copia con ffprobe
 * (vídeo + duración ≥ 60 s); copia a un temporal junto al destino, verifica tamaño y SHA-256 y renombra de forma atómica.
 * Los IDs, metadatos y progreso se conservan porque el ID de episodio depende de serie+temporada+número, no del archivo.
 * El resultado queda en data/recovery/<serie>-<fecha>.json.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEO = /\.(mkv|mp4|m4v|avi|webm|mov)$/i;
const [serie, src, ...flags] = process.argv.slice(2);
const apply = flags.includes('--apply');
if (!serie || !src) { console.error('Uso: recover-empty.mjs <serie> <carpeta-con-copias> [--apply]'); process.exit(2); }
const seriesDir = path.join(ROOT, 'media', 'serie', serie);
const srcDir = path.resolve(src);
if (!fs.existsSync(seriesDir)) { console.error(`No existe media/serie/${serie}`); process.exit(2); }
if (!fs.existsSync(srcDir) || srcDir.startsWith(seriesDir)) { console.error('La carpeta de copias debe existir y estar FUERA de la serie.'); process.exit(2); }

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const codeOf = (name, defaultSeason) => {
  let m = /S(\d{1,2})E(\d{1,3})/i.exec(name) ?? /\b(\d{1,2})x(\d{2,3})\b/i.exec(name);
  if (m) return `S${m[1].padStart(2, '0')}E${m[2].padStart(2, '0')}`;
  m = /[ _.\-]-?[ _.]?(\d{2,3})(?:v\d)?[ _.\[(]/.exec(` ${name}`);
  return m && defaultSeason ? `S${defaultSeason}E${m[1].padStart(2, '0')}` : null;
};
const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex'); // archivos de episodio: aceptable en una herramienta manual
const hashStream = (f) => new Promise((res, rej) => { const h = createHash('sha256'); fs.createReadStream(f).on('data', (c) => h.update(c)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const probe = (f) => {
  try {
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', f], { encoding: 'utf8', timeout: 30000 }));
    return { video: j.streams?.some((s) => s.codec_type === 'video'), duration: Number(j.format?.duration) || 0 };
  } catch { return { video: false, duration: 0 }; }
};

const empties = walk(seriesDir).filter((f) => VIDEO.test(f) && fs.statSync(f).size === 0);
const candidates = new Map();
for (const f of walk(srcDir).filter((f) => VIDEO.test(f) && fs.statSync(f).size > 0)) {
  const c = codeOf(path.basename(f), '01');
  if (c) candidates.set(c, [...(candidates.get(c) ?? []), f]);
}
const plan = [];
for (const dest of empties) {
  const code = codeOf(path.basename(dest));
  const list = code ? candidates.get(code) ?? [] : [];
  const item = { dest: path.relative(ROOT, dest), code, status: 'sin-copia', source: null };
  if (!code) item.status = 'nombre-sin-codigo';
  else if (list.length > 1) item.status = `ambiguo (${list.length} copias)`;
  else if (list.length === 1) {
    const p = probe(list[0]);
    item.source = list[0];
    item.status = p.video && p.duration >= 60 ? 'lista' : 'copia-no-valida (ffprobe)';
    item.duration = Math.round(p.duration);
  }
  plan.push(item);
}
console.log(`${empties.length} archivo(s) vacío(s) en ${serie}; copias candidatas: ${candidates.size}`);
for (const p of plan) console.log(`  ${p.code ?? '?'}  ${p.status}${p.source ? `  ←  ${p.source}` : ''}`);
if (!apply) { console.log('\nSimulación: no se cambió nada. Usa --apply para reemplazar los marcados como "lista".'); process.exit(0); }

const done = [];
for (const p of plan.filter((x) => x.status === 'lista')) {
  const dest = path.join(ROOT, p.dest);
  if (fs.statSync(dest).size !== 0) { console.log(`  ${p.code}: omitido, el destino ya no está vacío`); continue; }
  const finalPath = dest.replace(/\.[^.]+$/, path.extname(p.source).toLowerCase());
  const tmp = `${finalPath}.part`;
  fs.copyFileSync(p.source, tmp);
  const [a, b] = await Promise.all([hashStream(p.source), hashStream(tmp)]);
  if (a !== b || fs.statSync(tmp).size !== fs.statSync(p.source).size) { fs.rmSync(tmp, { force: true }); console.log(`  ${p.code}: verificación FALLIDA, destino intacto`); continue; }
  fs.renameSync(tmp, finalPath);
  if (finalPath !== dest) fs.rmSync(dest); // era un archivo vacío: no contiene datos
  done.push({ code: p.code, dest: path.relative(ROOT, finalPath), sha256: a, source: p.source });
  console.log(`  ${p.code}: recuperado (${a.slice(0, 12)}…)`);
}
fs.mkdirSync(path.join(ROOT, 'data', 'recovery'), { recursive: true });
const rec = path.join(ROOT, 'data', 'recovery', `${serie.replace(/\W+/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(rec, JSON.stringify({ serie, appliedAt: new Date().toISOString(), recovered: done }, null, 2));
console.log(`\n${done.length} recuperado(s). Registro: ${path.relative(ROOT, rec)}. Pulsa «Actualizar biblioteca» en /admin/library.`);
