#!/usr/bin/env node
/**
 * backup-restore.mjs — verifica y restaura una COPIA DE LA APLICACIÓN (data/backups/app-<fecha>).
 *
 *   node scripts/backup-restore.mjs list
 *   node scripts/backup-restore.mjs verify <copia>                         comprueba manifiesto y SHA-256
 *   node scripts/backup-restore.mjs restore <copia> --target <raíz>        simulación
 *   node scripts/backup-restore.mjs restore <copia> --target <raíz> --apply
 *
 * <raíz> es una carpeta de proyecto (con media/serie y data/). Restaura metadata.json/episodes.json de cada serie que EXISTA en
 * <raíz>/media/serie, el artwork administrativo, el historial y la base (data/homeflix.db). Nunca restaura vídeos (no vienen en la
 * copia), nunca sobrescribe un archivo sin dejar el anterior como <archivo>.pre-restore y se niega a operar sobre el proyecto
 * actual salvo con --allow-live. Detén NovaPlay antes de restaurar la base de datos.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, arg, ...rest] = process.argv.slice(2);
const flag = (n) => rest.includes(n);
const val = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');

if (cmd === 'list') {
  const dir = path.join(ROOT, 'data', 'backups');
  for (const n of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.startsWith('app-')).sort() : []) console.log(n);
  process.exit(0);
}
if (!arg || !['verify', 'restore'].includes(cmd)) { console.error('Uso: backup-restore.mjs list | verify <copia> | restore <copia> --target <raíz> [--apply]'); process.exit(2); }
const dir = path.resolve(fs.existsSync(arg) ? arg : path.join(ROOT, 'data', 'backups', arg));
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
if (manifest.kind !== 'novaplay-app-backup') { console.error('No es una copia de NovaPlay.'); process.exit(2); }
let bad = 0;
for (const f of manifest.files) {
  const p = path.join(dir, f.path);
  if (!fs.existsSync(p) || fs.statSync(p).size !== f.bytes || sha(p) !== f.sha256) { bad++; console.log(`  ✗ ${f.path}`); }
}
console.log(`${manifest.files.length - bad}/${manifest.files.length} archivos verificados (copia de ${manifest.createdAt}, sin vídeos).`);
if (bad) process.exit(1);
if (cmd === 'verify') process.exit(0);

const target = val('--target') ? path.resolve(val('--target')) : null;
if (!target) { console.error('Falta --target <raíz> (usa una carpeta aislada para validar).'); process.exit(2); }
if (target === ROOT && !flag('--allow-live')) { console.error('Se niega a restaurar sobre el proyecto actual sin --allow-live (y con NovaPlay detenido).'); process.exit(2); }
const apply = flag('--apply');
let n = 0, skipped = 0;
for (const f of manifest.files) {
  let dest;
  if (f.path.startsWith('series/')) {
    const [, folder, name] = f.path.split('/');
    if (!fs.existsSync(path.join(target, 'media', 'serie', folder))) { skipped++; continue; }
    dest = path.join(target, 'media', 'serie', folder, name);
  } else if (f.path.startsWith('movies/')) {
    const [, folder, name] = f.path.split('/');
    if (!fs.existsSync(path.join(target, 'media', 'peliculas', folder))) { skipped++; continue; }
    dest = path.join(target, 'media', 'peliculas', folder, name);
  } else if (f.path === 'data/novaplay.db') dest = path.join(target, 'data', 'homeflix.db');
  else if (f.path.startsWith('data/')) dest = path.join(target, f.path);
  else continue; // config/effective-config.json es solo informativa
  n++;
  if (!apply) { console.log(`  [simulación] ${f.path} → ${path.relative(target, dest)}`); continue; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) fs.copyFileSync(dest, `${dest}.pre-restore`);
  const tmp = `${dest}.restoring`;
  fs.copyFileSync(path.join(dir, f.path), tmp);
  fs.renameSync(tmp, dest);
}
if (apply && fs.existsSync(path.join(target, 'data', 'homeflix.db'))) for (const s of ['-wal', '-shm']) fs.rmSync(path.join(target, 'data', `homeflix.db${s}`), { force: true });
console.log(`${apply ? 'Restaurados' : 'A restaurar'}: ${n} archivo(s); ${skipped} omitido(s) (la serie no existe en el destino).`);
