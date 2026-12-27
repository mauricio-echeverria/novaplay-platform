#!/usr/bin/env node
/**
 * Normaliza FÍSICAMENTE una serie al estándar "Season NN/SxxEyy.ext" (y "Specials/S00Eyy - Título.ext").
 * Operación puntual y explícita: el escáner de HomeFlix nunca mueve archivos. Sirve para cualquier serie.
 *
 *   node scripts/reorganize-series.mjs "media/serie/Mi Serie"                     simulación (por defecto)
 *   node scripts/reorganize-series.mjs "media/serie/Mi Serie" --hash              simulación + inventario SHA-256
 *   node scripts/reorganize-series.mjs "media/serie/Mi Serie" --apply             ejecuta (solo con autorización)
 *
 * Detección automática (sin flags): archivos sueltos en la raíz = temporada 1 (o la que diga su SxxEyy);
 * carpetas "Season N", "Temporada N", "S03" = esa temporada; "Specials", "Especiales", "Season 0" = temporada 0.
 * Flags de ayuda cuando el nombre no basta:
 *   --offset "<subcarpeta>=<n>"  suma n al número de episodio de esa subcarpeta ("." = raíz; segunda parte de una temporada partida).
 *   --season "<subcarpeta>=<n>"   fuerza la temporada de una subcarpeta ("." = archivos de la raíz). Repetible.
 *   --special "<archivo>=<n>"     película/OVA/especial: va a Specials/S00E0n - <título>.ext (n elegido por ti). Repetible.
 *   --episode "<archivo>=SxxEyy"  asigna temporada y episodio exactos (numeración local distinta de la oficial). Admite "<subcarpeta>/<archivo>". Repetible.
 *   --skip "<archivo>"            lo deja donde está (no se mueve ni se cuenta). Repetible.
 *   --revert <manifiesto.json>    deshace una operación guardada en data/reorg/ (simulación; con --apply la ejecuta).
 *   --catalog <url>               HomeFlix en marcha (defecto http://localhost:3000) para anotar el ID previo de cada
 *                                 episodio y así migrar el progreso de reproducción.
 *
 * Garantías: conserva número de episodio y extensión; no rellena huecos; no sobrescribe; aborta ANTES de mover nada
 * si hay conflictos (duplicados, destino existente, nombre sin número, carpeta vs. archivo contradictorios);
 * verifica tamaño + SHA-256 antes y después; solo mueve (rename); borra una carpeta vieja únicamente si queda vacía
 * (un .DS_Store cuenta como basura, no como medio). Idempotente: sobre una serie ya organizada no cambia nada
 * ni escribe manifiesto. Con --apply guarda data/reorg/<serie>-<fecha>.json (migración del progreso).
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const VIDEO_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov', '.ogv', '.mkv', '.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mpg', '.mpeg', '.3gp']);
const nat = (a, b) => a.localeCompare(b, 'es', { numeric: true });
const pad = (n, w = 2) => String(n).padStart(w, '0');
const norm = (s) => s.normalize('NFC');

/** Carpeta -> número de temporada (0 = especiales) o null si no parece carpeta de temporada. */
export function seasonFromFolder(name) {
  const n = norm(name).trim();
  if (/^(specials?|especiales|extras?)$/i.test(n)) return 0;
  const m = /^(?:season|temporada|temp\.?|t|s)\s*0*(\d{1,3})$/i.exec(n);
  return m ? Number(m[1]) : null;
}

/**
 * Código de episodio de un nombre de archivo.
 * { season?, episode } | null. Orden: SxxEyy · NxM · "Episodio/Episode/Ep N" · "SIGLA - 117 - Título" · número inicial ("007_titulo") · "S02-05" · "Titulo_01_Sub" · "Serie (3)" · número final ("Serie - 01").
 * Los decimales ("Evangelion 1.0") no cuentan como número de episodio.
 */
export function parseEpisode(fileName) {
  const base = norm(path.basename(fileName, path.extname(fileName)));
  let m = /(?:^|[^a-z0-9])s(\d{1,3})\s*[ex](\d{1,4})(?!\d)/i.exec(base);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = /(?:^|[^0-9])(\d{1,2})x(\d{1,4})(?!\d)/i.exec(base);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  // "Serie S02-05" / "Serie S2 - 05": temporada y episodio separados por guion.
  m = /(?:^|[^a-z0-9])s(\d{1,2})\s*-\s*(\d{1,4})(?!\d)/i.exec(base);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = /(?:^|[^a-z])(?:episodio|episode|capitulo|capítulo|cap|ep|e)\s*\.?\s*(\d{1,4})(?!\d)/i.exec(base);
  if (m) return { episode: Number(m[1]) };
  // "DBZ - 117 - Título": sigla corta + número + título.
  m = /^[a-z]{2,6}\s*-\s*(\d{1,4})\s*-\s*\S/i.exec(base);
  if (m) return { episode: Number(m[1]) };
  // "11 eyes 01": el número inicial sin relleno forma parte del nombre de la serie y el episodio es el número final con relleno de ceros.
  m = /^[1-9]\d?\s+\D.*\s(\d{2})\s*$/u.exec(base);
  if (m) return { episode: Number(m[1]) };
  // Número al inicio seguido de título ("007_titulo", "019 Título"): el título no puede empezar por otro dígito (excluye "2.0").
  m = /^0*(\d{1,4})[\s._-]+(?!\d)[^\s._-]/u.exec(base);
  if (m) return { episode: Number(m[1]) };
  // "Serie - 01 [etiquetas]" aunque las etiquetas estén mal cerradas; un decimal ("07.5") no entra.
  m = /\s[-–]\s*(\d{1,4})\s*\[/.exec(base);
  if (m) return { episode: Number(m[1]) };
  // "Titulo_01_Subtitulo" (guiones bajos a ambos lados) y "Serie (3)" (número entre paréntesis al final).
  m = /_0*(\d{1,3})_+(?!\d)[^_]/.exec(base) ?? /\s\((\d{1,3})\)\s*$/.exec(base);
  if (m) return { episode: Number(m[1]) };
  // Número final: se ignoran etiquetas de release en los bordes ("[Grupo] Serie 01 [sitio]") y marcas de cierre ("12 FIN").
  const core = stripReleaseNoise(base);
  m = /(?:^|[^\d.,])(\d{1,4})\s*$/.exec(core);
  if (m && !/\d[.,]\d{1,2}\s*$/.test(core)) return { episode: Number(m[1]) };
  return null;
}

/** Quita [grupo]/(etiqueta) al principio y al final y marcas "FIN/END/Final/Finale" tras el número. Un [Not] dentro del título se conserva. */
export function stripReleaseNoise(base) {
  let t = base;
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = t
      .replace(/^[\s._-]+|[\s._-]+$/g, '')
      .replace(/^(?:\[[^\]]*\]|\([^)]*\))/, ' ')
      .replace(/(?:\[[^\]]*\]|\([^)]*\))$/, ' ')
      .replace(/(\d)\s*[-–]?\s*(?:fin|end|final|finale)\s*$/i, '$1');
  }
  return t.trim();
}

function parseArgs(argv) {
  const a = { seasons: [], offsets: [], specials: [], episodes: [], skips: [], apply: false, hash: false, dir: null, revert: null, catalog: process.env.HOMEFLIX_URL ?? 'http://localhost:3000' };
  const eq = (v, flag) => {
    const m = /^(.*)=(-?\d+)$/.exec(v ?? '');
    if (!m) throw new Error(`${flag} requiere "<nombre>=<n>"`);
    return { name: m[1], n: Number(m[2]) };
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--apply') a.apply = true;
    else if (t === '--hash') a.hash = true;
    else if (t === '--revert') a.revert = argv[++i] ?? '';
    else if (t === '--catalog') a.catalog = (argv[++i] ?? '').replace(/\/$/, '');
    else if (t === '--season') a.seasons.push(eq(argv[++i], '--season'));
    else if (t === '--offset') a.offsets.push(eq(argv[++i], '--offset'));
    else if (t === '--special') a.specials.push(eq(argv[++i], '--special'));
    else if (t === '--episode') {
      const m = /^(.+)=S(\d{1,3})E(\d{1,4})$/i.exec(argv[++i] ?? '');
      if (!m || Number(m[2]) === 0) throw new Error('--episode requiere "<archivo>=SxxEyy" (para especiales usa --special)');
      a.episodes.push({ name: m[1], season: Number(m[2]), episode: Number(m[3]) });
    } else if (t === '--skip') a.skips.push(argv[++i] ?? '');
    else if (t.startsWith('--')) throw new Error(`Opción desconocida: ${t}`);
    else if (!a.dir) a.dir = t;
  }
  if (!a.dir && !a.revert) throw new Error('Uso: reorganize-series.mjs <carpeta-serie> [--season "<sub>=<n>"] [--special "<archivo>=<n>"] [--episode "<archivo>=SxxEyy"] [--skip "<archivo>"] [--hash] [--apply]   |   --revert <manifiesto.json> [--apply]');
  return a;
}

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });

const isVideo = (e) => e.isFile() && !e.name.startsWith('.') && VIDEO_EXT.has(path.extname(e.name).toLowerCase());

/** Plan puro (sin tocar el disco salvo lecturas). Devuelve { items, problems, notes }. */
export async function buildPlan(seriesDir, args) {
  const items = [];
  const problems = [];
  const notes = [];
  const skips = new Set(args.skips.map(norm));
  const specialByName = new Map(args.specials.map((s) => [norm(s.name), s.n]));
  const episodeByName = new Map((args.episodes ?? []).map((e) => [norm(e.name), { season: e.season, episode: e.episode }]));
  const usedEpisodes = new Set();
  const offsetBy = new Map((args.offsets ?? []).map((o) => [norm(o.name), o.n]));
  const seasonOverride = new Map(args.seasons.map((s) => [norm(s.name), s.n]));

  // Orígenes: raíz (".") y subcarpetas de primer nivel.
  const sources = [{ folder: '.', dir: seriesDir, season: seasonOverride.get('.') ?? null, auto: true }];
  for (const e of (await fs.readdir(seriesDir, { withFileTypes: true })).sort((a, b) => nat(a.name, b.name))) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const forced = seasonOverride.get(norm(e.name));
    const fromName = seasonFromFolder(e.name);
    const season = forced ?? fromName;
    if (season === null) {
      // Carpeta desconocida: si contiene vídeos hay que decir qué es (nunca se adivina).
      const inner = (await fs.readdir(path.join(seriesDir, e.name), { withFileTypes: true })).filter(isVideo);
      if (inner.length) problems.push(`Carpeta "${e.name}" con ${inner.length} vídeo(s) y temporada desconocida: usa --season "${e.name}=<n>"`);
      continue;
    }
    sources.push({ folder: e.name, dir: path.join(seriesDir, e.name), season, auto: false });
  }
  for (const k of seasonOverride.keys()) if (k !== '.' && !sources.some((s) => norm(s.folder) === k)) problems.push(`--season: no existe la subcarpeta "${k}"`);

  for (const src of sources) {
    const files = (await fs.readdir(src.dir, { withFileTypes: true })).filter(isVideo).map((e) => e.name).sort(nat);
    for (const name of files) {
      const fromRel = src.folder === '.' ? name : `${src.folder}/${name}`;
      if (skips.has(norm(name)) || skips.has(norm(fromRel))) {
        notes.push(`Omitido (--skip): ${fromRel}`);
        continue;
      }
      const ext = path.extname(name);
      const special = specialByName.get(norm(name)) ?? specialByName.get(norm(fromRel));
      if (special !== undefined) {
        const parsed = /^S00E(\d+)(?:\s*-\s*(.+))?$/i.exec(path.basename(name, ext));
        const title = parsed ? (parsed[2] ?? '') : path.basename(name, ext);
        const toRel = `Specials/S00E${pad(special)}${title ? ` - ${title.trim()}` : ''}${ext}`;
        items.push({ kind: 'special', season: 0, episode: special, fromRel, toRel, from: path.join(seriesDir, fromRel), to: path.join(seriesDir, toRel) });
        continue;
      }
      const exactKey = [norm(fromRel), norm(name)].find((k) => episodeByName.has(k));
      const exact = exactKey === undefined ? null : episodeByName.get(exactKey);
      if (exact) usedEpisodes.add(exactKey);
      const code0 = parseEpisode(name);
      const code = exact ? exact : code0 && offsetBy.has(norm(src.folder)) ? { ...code0, episode: code0.episode + offsetBy.get(norm(src.folder)) } : code0;
      if (!code) {
        problems.push(`Sin número de episodio reconocible: ${fromRel} (¿película/OVA? usa --special "${name}=<n>"; o --skip)`);
        continue;
      }
      // Temporada: la de la carpeta (o la raíz = 1); si el archivo trae otra, es un conflicto: se informa.
      const folderSeason = exact ? exact.season : src.season;
      const season = folderSeason ?? code.season ?? 1;
      if (folderSeason !== null && code.season !== undefined && code.season !== folderSeason) {
        problems.push(`Conflicto carpeta/archivo: ${fromRel} (carpeta = temporada ${folderSeason}, archivo = temporada ${code.season})`);
        continue;
      }
      if (season === 0) {
        // Especiales: Specials/S00Eyy[ - Título].ext; si ya lo es, no se toca.
        const stem = path.basename(name, ext);
        const done = src.folder === 'Specials' && new RegExp(`^S00E0*${code.episode}(?:\\s*-\\s*.+)?$`, 'i').test(stem);
        const title = /^S\d+E\d+\s*-\s*(.+)$/i.exec(stem)?.[1];
        const toRel = done ? fromRel : `Specials/S00E${pad(code.episode)}${title ? ` - ${title}` : ''}${ext}`;
        items.push({ kind: 'special', season: 0, episode: code.episode, fromRel, toRel, from: path.join(seriesDir, fromRel), to: path.join(seriesDir, toRel) });
        continue;
      }
      const width = Math.max(2, String(code.episode).length);
      const title = /^S\d+E\d+\s*-\s*(.+)$/i.exec(path.basename(name, ext))?.[1];
      const toRel = `Season ${pad(season)}/S${pad(season)}E${pad(code.episode, width)}${title ? ` - ${title}` : ''}${ext}`;
      // Ya organizado: mismo episodio en la carpeta correcta con nombre estándar => sin cambios.
      const alreadyStandard = src.folder === `Season ${pad(season)}` && new RegExp(`^S${pad(season)}E0*${code.episode}(?:\\s*-\\s*.+)?$`, 'i').test(path.basename(name, ext)) && /^S\d+E\d+/i.test(name);
      const finalRel = alreadyStandard ? fromRel : toRel;
      items.push({ kind: 'episode', season, episode: code.episode, fromRel, toRel: finalRel, from: path.join(seriesDir, fromRel), to: path.join(seriesDir, finalRel) });
    }
  }

  for (const k of episodeByName.keys()) if (!usedEpisodes.has(k)) problems.push(`--episode: no existe el archivo "${k}"`);

  // Conflictos: dos orígenes -> mismo episodio/destino, y destinos ya ocupados por otro archivo.
  const byEp = new Map();
  for (const it of items) {
    const key = `${it.season}:${it.episode}`;
    byEp.set(key, [...(byEp.get(key) ?? []), it]);
  }
  for (const [key, list] of byEp) {
    if (list.length > 1) problems.push(`Duplicado (temporada/episodio ${key.replace(':', '/')}): ${list.map((i) => i.fromRel).join(' | ')}`);
  }
  const sources2 = new Set(items.map((i) => i.from));
  for (const it of items) {
    if (it.from === it.to) continue;
    try {
      await fs.lstat(it.to);
      // Un destino ocupado solo es aceptable si ese archivo también se va a mover (no ocurre al mover a nombres distintos).
      if (!sources2.has(it.to)) problems.push(`El destino ya existe (no se sobrescribe): ${it.toRel}`);
    } catch {
      /* libre */
    }
  }
  return { items, problems, notes };
}

/** Consulta (best-effort) el catálogo vivo para anotar el ID actual de cada archivo: base de la migración del progreso. */
async function catalogIds(catalogUrl, seriesName) {
  try {
    const list = await (await fetch(`${catalogUrl}/api/series`, { signal: AbortSignal.timeout(4000) })).json();
    const s = list.series.find((x) => norm(x.name) === norm(seriesName));
    if (!s) return null;
    const detail = await (await fetch(`${catalogUrl}/api/series/${s.id}`, { signal: AbortSignal.timeout(4000) })).json();
    const byFile = new Map();
    for (const season of detail.seasons) for (const e of season.episodes) byFile.set(norm(e.fileName), byFile.has(norm(e.fileName)) ? null : e.id);
    return byFile;
  } catch {
    return null;
  }
}

/**
 * Deshace una reorganización a partir de su manifiesto: cada archivo debe seguir en su destino con el mismo
 * SHA-256 y su origen original debe estar libre (nunca sobrescribe). Con --apply mueve de vuelta, verifica,
 * borra carpetas que queden vacías y retira el manifiesto (<nombre>.reverted) para que deje de migrar IDs.
 */
async function revertManifest(manifestPath, { apply = false, mediaRoot, log = console.log } = {}) {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const seriesDir = path.join(mediaRoot, manifest.series);
  const problems = [];
  const moves = (manifest.moves ?? []).filter((m) => m.from !== m.to);
  for (const m of moves) {
    const cur = path.join(seriesDir, m.to);
    const orig = path.join(seriesDir, m.from);
    try {
      const st = await fs.lstat(cur);
      if (!st.isFile() || st.size !== m.size || (await sha256(cur)) !== m.sha256) problems.push(`No coincide con el manifiesto (¿modificado?): ${m.to}`);
    } catch {
      problems.push(`No existe en su destino: ${m.to}`);
    }
    try {
      await fs.lstat(orig);
      problems.push(`El origen original ya existe (no se sobrescribe): ${m.from}`);
    } catch {
      /* libre */
    }
  }
  log(`Revertir "${manifest.series}": ${moves.length} archivo(s)`);
  for (const m of moves) log(`  ← ${m.to}  ->  ${m.from}`);
  if (problems.length) return { ok: false, problems, moved: 0 };
  if (!apply) {
    log('\n(simulación) Añade --apply para revertir.');
    return { ok: true, problems, moved: 0 };
  }
  for (const m of moves) await fs.mkdir(path.dirname(path.join(seriesDir, m.from)), { recursive: true });
  for (const m of moves) await fs.rename(path.join(seriesDir, m.to), path.join(seriesDir, m.from));
  let bad = 0;
  for (const m of moves) {
    const f = path.join(seriesDir, m.from);
    if ((await fs.stat(f)).size !== m.size || (await sha256(f)) !== m.sha256) {
      bad++;
      log(`  ✗ DIFERENTE tras revertir: ${m.from}`);
    }
  }
  for (const dir of new Set(moves.map((m) => path.dirname(path.join(seriesDir, m.to))).filter((d) => d !== seriesDir))) {
    try {
      const left = await fs.readdir(dir);
      if (left.length === 1 && left[0] === '.DS_Store') await fs.rm(path.join(dir, '.DS_Store'));
      if ((await fs.readdir(dir)).length === 0) {
        await fs.rmdir(dir);
        log(`Carpeta vacía eliminada: ${path.relative(seriesDir, dir)}`);
      }
    } catch {
      /* ya no existe */
    }
  }
  if (!bad) await fs.rename(manifestPath, `${manifestPath}.reverted`);
  log(`\n${bad ? '✗' : '✓'} ${moves.length} archivo(s) devueltos a su sitio; ${moves.length - bad} verificados (SHA-256).${bad ? '' : ` Manifiesto retirado: ${path.basename(manifestPath)}.reverted`}`);
  return { ok: bad === 0, problems, moved: moves.length - bad, bad };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.revert) {
    const root = path.resolve(import.meta.dirname, '..');
    const mediaRoot = path.resolve(root, process.env.MEDIA_ROOT ?? 'media/serie');
    const r = await revertManifest(path.resolve(args.revert), { apply: args.apply, mediaRoot });
    if (r.problems.length) {
      console.error(`\n✗ ${r.problems.length} problema(s); NO se mueve nada:`);
      for (const p of r.problems) console.error('  - ' + p);
      process.exit(2);
    }
    if (!r.ok) process.exit(3);
    return;
  }
  const seriesDir = path.resolve(args.dir);
  const seriesName = path.basename(seriesDir);
  const projectRoot = path.resolve(import.meta.dirname, '..');
  const dataDir = path.resolve(projectRoot, process.env.DATA_DIR ?? 'data'); // mismo DATA_DIR que el backend
  const { items, problems, notes } = await buildPlan(seriesDir, args);

  const changes = items.filter((i) => i.from !== i.to);
  const standard = items.length - changes.length;
  console.log(`Serie: ${seriesName}`);
  for (const s of [...new Set(items.map((i) => i.season))].sort((a, b) => a - b)) {
    const eps = items.filter((i) => i.season === s).map((i) => i.episode).sort((a, b) => a - b);
    if (s === 0) {
      console.log(`  Especiales: ${eps.length} (S00E${eps.map((n) => pad(n)).join(', E')})`);
      continue;
    }
    const max = Math.max(...eps);
    const missing = Array.from({ length: max }, (_, i) => i + 1).filter((i) => !eps.includes(i));
    console.log(`  Temporada ${s}: ${eps.length} episodios (1–${max}); faltan: ${missing.length ? missing.join(', ') : 'ninguno'}`);
  }
  for (const n of notes) console.log(`  ${n}`);
  const sorted = [...items].sort((a, b) => a.season - b.season || a.episode - b.episode);

  if (args.hash || args.apply) {
    console.log('\nInventario (tamaño · SHA-256):');
    for (const it of sorted) {
      it.size = (await fs.stat(it.from)).size;
      it.sha256 = await sha256(it.from);
      console.log(`  ${it.sha256}  ${String(it.size).padStart(11)}  ${it.fromRel}`);
    }
    if (args.hash && !args.apply) {
      const invDir = path.join(dataDir, 'reorg', 'inventory');
      await fs.mkdir(invDir, { recursive: true });
      const file = path.join(invDir, `${seriesName.replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      await fs.writeFile(file, JSON.stringify({ series: seriesName, files: sorted.map((i) => ({ file: i.fromRel, size: i.size, sha256: i.sha256 })) }, null, 2));
      console.log(`  (inventario guardado en ${path.relative(projectRoot, file)})`);
    }
  }

  console.log('\nPlan:');
  for (const it of sorted) console.log(`  ${it.from === it.to ? '=' : '→'} ${it.fromRel}${it.from === it.to ? '  (ya organizado)' : `  ->  ${it.toRel}`}`);
  if (problems.length) {
    console.error(`\n✗ ${problems.length} problema(s); NO se mueve nada:`);
    for (const p of problems) console.error('  - ' + p);
    process.exit(2);
  }
  if (changes.length === 0) {
    console.log(`\n✓ Nada que hacer: ${standard} archivo(s) ya siguen el estándar (idempotente, sin cambios ni manifiesto).`);
    return;
  }
  if (!args.apply) {
    console.log(`\n(simulación) ${changes.length} por mover, ${standard} ya organizados. Añade --apply para ejecutar.`);
    return;
  }

  // ── IDs previos del catálogo vivo (para migrar el progreso) ──────────────────
  const ids = await catalogIds(args.catalog, seriesName);
  if (!ids) console.warn(`\n⚠ No se pudo consultar HomeFlix en ${args.catalog}: se moverá igual, pero el progreso guardado con IDs previos no se podrá migrar. (Arranca HomeFlix o usa --catalog.)`);

  // ── Mover (rename atómico; nunca copia ni sobrescribe) ───────────────────────
  for (const it of changes) await fs.mkdir(path.dirname(it.to), { recursive: true });
  for (const it of changes) {
    try {
      await fs.lstat(it.to);
      throw new Error(`El destino apareció durante la operación: ${it.toRel}`);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    await fs.rename(it.from, it.to);
  }

  // ── Verificación DESPUÉS ─────────────────────────────────────────────────────
  console.log('\nVerificando SHA-256 (después)…');
  let bad = 0;
  for (const it of changes) {
    const st = await fs.stat(it.to);
    it.verified = st.size === it.size && (await sha256(it.to)) === it.sha256;
    if (!it.verified) {
      bad++;
      console.error(`  ✗ DIFERENTE: ${it.toRel}`);
    }
  }

  // ── Limpiar carpetas viejas SOLO si quedan vacías ────────────────────────────
  const oldDirs = new Set(changes.map((i) => path.dirname(i.from)).filter((d) => d !== seriesDir));
  for (const dir of oldDirs) {
    let left;
    try {
      left = await fs.readdir(dir);
    } catch {
      continue;
    }
    if (left.length === 1 && left[0] === '.DS_Store') {
      await fs.rm(path.join(dir, '.DS_Store'));
      left = [];
    }
    if (left.length === 0) {
      await fs.rmdir(dir);
      console.log(`Carpeta vacía eliminada: ${path.relative(seriesDir, dir)}`);
    } else console.log(`Carpeta conservada (contiene ${left.length} elemento/s): ${path.relative(seriesDir, dir)}`);
  }

  // ── Manifiesto ───────────────────────────────────────────────────────────────
  const outDir = path.join(dataDir, 'reorg');
  await fs.mkdir(outDir, { recursive: true });
  const manifest = path.join(outDir, `${seriesName.replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await fs.writeFile(
    manifest,
    JSON.stringify(
      {
        series: seriesName,
        appliedAt: new Date().toISOString(),
        moves: changes.map((i) => ({ from: i.fromRel, to: i.toRel, season: i.season, episode: i.episode, size: i.size, sha256: i.sha256, verified: i.verified, ...(ids?.get(norm(path.basename(i.fromRel))) ? { fromId: ids.get(norm(path.basename(i.fromRel))) } : {}) })),
      },
      null,
      2,
    ),
  );
  console.log(`\n${bad === 0 ? '✓' : '✗'} ${changes.length} archivos movidos; ${changes.length - bad} verificados (tamaño + SHA-256). Manifiesto: ${path.relative(projectRoot, manifest)}`);
  if (bad) process.exit(3);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('✗', e.message);
    process.exit(1);
  });
}
