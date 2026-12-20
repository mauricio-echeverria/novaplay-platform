#!/usr/bin/env node
/**
 * episode-metadata.mjs — gestión INCREMENTAL de los metadatos por episodio (episodes.json) de cada serie.
 *
 * NovaPlay solo LEE episodes.json (LocalMetadataProvider). Este script lo mantiene desde Claude Code / terminal;
 * no consulta Internet ni forma parte del servidor. Es genérico: no hay lógica por serie.
 *
 *   node scripts/episode-metadata.mjs status [serie]            cobertura (títulos / sinopsis) por serie
 *   node scripts/episode-metadata.mjs pending [serie] [--json]  episodios sin título o sin sinopsis (para reanudar)
 *   node scripts/episode-metadata.mjs import <serie> <borrador.json> [--force] [--apply]
 *                                                              fusiona un borrador validado en episodes.json
 *   node scripts/episode-metadata.mjs report                    informe de cobertura global (data/episode-metadata-report.txt)
 *
 * Borrador (lo redacta Claude a partir de una fuente fiable, UNA llamada por serie o temporada):
 *   { "sources": ["https://…"], "episodes": { "S01E01": { "title": "…", "titleOrigin": "latam|spain|original|translation",
 *                                                          "originalTitle": "…", "description": "…", "airDate": "2024-04-13" } } }
 *
 * Reglas: `import` es una simulación salvo con --apply; NUNCA sobrescribe un título/sinopsis válido (salvo --force);
 * las claves deben ser "SxxEyy" y existir en disco (no se aceptan episodios que no estén en la biblioteca);
 * escritura atómica; el avance por serie queda en data/episode-metadata-progress.json (reanudable, idempotente).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEDIA = path.join(ROOT, 'media', 'serie');
const DATA = path.join(ROOT, 'data');
const PROGRESS = path.join(DATA, 'episode-metadata-progress.json');
const REPORT = path.join(DATA, 'episode-metadata-report.txt');
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.avi', '.webm', '.m4v', '.mov', '.wmv', '.flv', '.ts', '.mpg', '.mpeg', '.m2ts', '.3gp', '.ogv']);

const KEY = /^S(\d{1,3})E(\d{1,4})$/i;
const ORIGINS = ['latam', 'spain', 'original', 'translation'];
const AIR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const pick = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

const keyOf = (season, episode) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
const canon = (key) => {
  const m = KEY.exec(String(key).trim());
  return m ? keyOf(Number(m[1]), Number(m[2])) : null;
};

function validDate(v) {
  if (typeof v !== 'string' || !AIR_DATE.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? undefined : v;
}

/** Misma validación que backend/src/library/metadata/episodes.ts (hay una prueba que las compara). */
export function sanitizeEpisode(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out = {
    title: pick(raw.title, 200),
    originalTitle: pick(raw.originalTitle, 200),
    description: pick(raw.description, 1200),
    airDate: validDate(raw.airDate),
    titleOrigin: ORIGINS.find((o) => o === raw.titleOrigin),
  };
  const clean = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
  if (clean.title && /^(?:episodio|episode|cap[ií]tulo)\s*\d+$/i.test(clean.title)) delete clean.title;
  return clean.title || clean.description || clean.originalTitle || clean.airDate ? clean : undefined;
}

/** Episodios que existen en disco: { 'S01E01': 'ruta relativa' }. Estructura estándar SxxEyy.ext (solo lectura). */
function episodesOnDisk(seriesDir) {
  const out = new Map();
  const walk = (dir, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name), [...rel, e.name]);
      else if (e.isFile() && VIDEO_EXT.has(path.extname(e.name).toLowerCase())) {
        const m = /^S(\d{1,3})E(\d{1,4})/i.exec(e.name);
        if (m) out.set(keyOf(Number(m[1]), Number(m[2])), [...rel, e.name].join('/'));
      }
    }
  };
  walk(seriesDir, []);
  return out;
}

function readEpisodesJson(seriesDir) {
  const file = path.join(seriesDir, 'episodes.json');
  if (!fs.existsSync(file)) return { episodes: {}, sources: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const episodes = {};
    for (const [k, v] of Object.entries(raw?.episodes ?? {})) {
      const key = canon(k);
      const meta = key ? sanitizeEpisode(v) : undefined;
      if (key && meta) episodes[key] = meta;
    }
    return { episodes, sources: Array.isArray(raw?.sources) ? raw.sources.filter((u) => typeof u === 'string') : [] };
  } catch {
    return { episodes: {}, sources: [], invalid: true };
  }
}

/** Fusiona un borrador en lo existente. No sobrescribe campos válidos salvo force. Devuelve { merged, stats }. */
export function mergeDraft(existing, draftEpisodes, onDisk, { force = false } = {}) {
  const merged = { ...existing };
  const stats = { added: 0, completed: 0, kept: 0, replaced: 0, unknownKey: [], invalid: [] };
  for (const [rawKey, rawValue] of Object.entries(draftEpisodes ?? {})) {
    const key = canon(rawKey);
    if (!key) {
      stats.invalid.push(rawKey);
      continue;
    }
    if (!onDisk.has(key)) {
      stats.unknownKey.push(key);
      continue;
    }
    const meta = sanitizeEpisode(rawValue);
    if (!meta) {
      stats.invalid.push(key);
      continue;
    }
    const cur = merged[key];
    if (!cur) {
      merged[key] = meta;
      stats.added++;
      continue;
    }
    const next = { ...cur };
    let changed = false;
    for (const [field, value] of Object.entries(meta)) {
      if (cur[field] === undefined) {
        next[field] = value;
        changed = true;
      } else if (force && cur[field] !== value) {
        next[field] = value;
        stats.replaced++;
        changed = true;
      } else if (cur[field] !== value) stats.kept++;
    }
    merged[key] = next;
    if (changed) stats.completed++;
  }
  return { merged, stats };
}

const sortKeys = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function seriesFolders(only) {
  let dirs = [];
  try {
    dirs = fs.readdirSync(MEDIA, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  } catch {
    return [];
  }
  dirs.sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  return only ? dirs.filter((d) => d === only) : dirs;
}

function coverage(name) {
  const dir = path.join(MEDIA, name);
  const onDisk = episodesOnDisk(dir);
  const { episodes, invalid } = readEpisodesJson(dir);
  let titled = 0;
  let described = 0;
  const noTitle = [];
  const noDesc = [];
  for (const key of onDisk.keys()) {
    const m = episodes[key];
    if (m?.title) titled++;
    else noTitle.push(key);
    if (m?.description) described++;
    else noDesc.push(key);
  }
  const orphan = Object.keys(episodes).filter((k) => !onDisk.has(k));
  return { name, total: onDisk.size, titled, described, noTitle, noDesc, orphan, invalid: !!invalid };
}

function loadProgress() {
  try {
    return JSON.parse(fs.readFileSync(PROGRESS, 'utf8'));
  } catch {
    return { version: 1, series: {} };
  }
}

function saveProgress(cov, extra = {}) {
  const p = loadProgress();
  p.series[cov.name] = { total: cov.total, titled: cov.titled, described: cov.described, updatedAt: new Date().toISOString(), ...extra };
  writeAtomic(PROGRESS, JSON.stringify(p, null, 2) + '\n');
}

const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');
const line = (c) => `${c.name.padEnd(36)} ${String(c.total).padStart(4)} eps · títulos ${String(c.titled).padStart(4)} (${pct(c.titled, c.total).padStart(4)}) · sinopsis ${String(c.described).padStart(4)} (${pct(c.described, c.total).padStart(4)})${c.invalid ? ' · episodes.json INVÁLIDO' : ''}${c.orphan.length ? ` · ${c.orphan.length} entradas sin archivo` : ''}`;

function summary(list) {
  const t = list.reduce((a, c) => a + c.total, 0);
  const ti = list.reduce((a, c) => a + c.titled, 0);
  const de = list.reduce((a, c) => a + c.described, 0);
  return { t, ti, de, text: `TOTAL ${list.length} series · ${t} episodios · con título ${ti} (${pct(ti, t)}) · con sinopsis ${de} (${pct(de, t)}) · pendientes de título ${t - ti}` };
}

function parseArgs(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const pos = argv.filter((a) => !a.startsWith('--'));
  return { cmd: pos[0], a: pos[1], b: pos[2], flags };
}

function main() {
  const { cmd, a, b, flags } = parseArgs(process.argv.slice(2));
  if (cmd === 'status') {
    const list = seriesFolders(a).map(coverage);
    if (a && !list.length) return fail(`No existe la serie «${a}» en media/serie/.`);
    for (const c of list) console.log(line(c));
    console.log('\n' + summary(list).text);
    return 0;
  }
  if (cmd === 'pending') {
    const list = seriesFolders(a).map(coverage).filter((c) => c.noTitle.length || c.noDesc.length);
    if (flags.has('--json')) {
      console.log(JSON.stringify(list.map((c) => ({ series: c.name, total: c.total, sinTitulo: c.noTitle, sinSinopsis: c.noDesc })), null, 2));
      return 0;
    }
    for (const c of list) console.log(`${c.name}: ${c.noTitle.length} sin título, ${c.noDesc.length} sin sinopsis (de ${c.total})`);
    console.log(`\n${list.length} series con pendientes.`);
    return 0;
  }
  if (cmd === 'import') {
    if (!a || !b) return fail('Uso: import <serie> <borrador.json> [--force] [--apply]');
    const dir = path.join(MEDIA, a);
    if (!fs.existsSync(dir)) return fail(`No existe la serie «${a}» en media/serie/.`);
    let draft;
    try {
      draft = JSON.parse(fs.readFileSync(path.resolve(b), 'utf8'));
    } catch (e) {
      return fail(`Borrador ilegible o JSON inválido: ${e.message}`);
    }
    const onDisk = episodesOnDisk(dir);
    const cur = readEpisodesJson(dir);
    if (cur.invalid) return fail('El episodes.json actual es inválido: corrígelo a mano antes de importar (no se sobrescribe a ciegas).');
    const { merged, stats } = mergeDraft(cur.episodes, draft.episodes, onDisk, { force: flags.has('--force') });
    const sources = [...new Set([...(cur.sources ?? []), ...(Array.isArray(draft.sources) ? draft.sources : [])].filter((u) => /^https?:\/\//i.test(u)))].slice(0, 20);
    console.log(`${a}: +${stats.added} nuevos · ${stats.completed} completados · ${stats.kept} conservados (ya tenían dato distinto) · ${stats.replaced} reemplazados`);
    if (stats.unknownKey.length) console.log(`  Ignorados (no existen en disco): ${stats.unknownKey.join(', ')}`);
    if (stats.invalid.length) console.log(`  Ignorados (clave o contenido inválido): ${stats.invalid.join(', ')}`);
    if (!flags.has('--apply')) {
      console.log('(simulación) Añade --apply para escribir episodes.json.');
      return stats.invalid.length || stats.unknownKey.length ? 2 : 0;
    }
    const out = { episodes: sortKeys(merged), ...(sources.length ? { sources } : {}) };
    writeAtomic(path.join(dir, 'episodes.json'), JSON.stringify(out, null, 2) + '\n');
    const cov = coverage(a);
    saveProgress(cov, { sourcesCount: sources.length });
    console.log('✓ ' + line(cov));
    return 0;
  }
  if (cmd === 'report') {
    const list = seriesFolders().map(coverage);
    const done = list.filter((c) => c.total && c.titled === c.total);
    const lines = [`INFORME DE COBERTURA DE METADATOS POR EPISODIO — ${new Date().toISOString().slice(0, 10)}`, '', summary(list).text, `Series completas (todos los episodios con título): ${done.length}`, '', ...list.map(line)];
    writeAtomic(REPORT, lines.join('\n') + '\n');
    for (const c of list) saveProgress(c);
    console.log(lines.join('\n'));
    console.log(`\nInforme guardado en ${path.relative(ROOT, REPORT)}`);
    return 0;
  }
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*\*|^ \* ?/gm, ''));
  return cmd ? 1 : 0;
}

function fail(msg) {
  console.error(msg);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
