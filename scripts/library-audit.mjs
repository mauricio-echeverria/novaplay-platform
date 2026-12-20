#!/usr/bin/env node
/**
 * Auditoría de SOLO LECTURA de media/serie/: estructura (según el plan de reorganize-series.mjs), metadata.json
 * (campos, descripción en español de 60–100 palabras, referencias) e imágenes locales. No modifica nada.
 *
 *   node scripts/library-audit.mjs            informe de todas las series
 *   node scripts/library-audit.mjs "Akikan"   solo esa serie
 *   --compat                                  evalúa con FFprobe cómo se reproduciría cada episodio (perfil de navegador conservador)
 *   --json                                    salida legible por máquina
 * Código de salida: 0 siempre, salvo --strict (1 si hay pendientes).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { buildPlan } from './reorganize-series.mjs';

const IMG = /\.(jpe?g|png|webp)$/i;
const WORDS = [60, 100];
const VIDEO_EXT = /\.(mp4|m4v|mkv|avi|webm|mov|wmv|flv|ts|m2ts|mpe?g|3gp|ogv)$/i;
const run = promisify(execFile);
// Perfil conservador (el peor caso razonable): MP4 + H.264 8 bits + AAC/MP3. El motor real decide con las capacidades del dispositivo.
const SAFE_V = new Set(['h264']);
const SAFE_A = new Set(['aac', 'mp3']);
const MP4_V = new Set(['h264', 'hevc', 'av1', 'vp9', 'mpeg4']);
const MP4_A = new Set(['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac']);

/** Cuenta cuántos episodios irían por cada modo de reproducción. Solo lectura: FFprobe no modifica nada. */
async function compat(seriesDir, withProbe) {
  const c = { direct: 0, remux: 0, audioTranscode: 0, videoTranscode: 0, empty: [], unreadable: [] };
  const walk = async (d) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) await walk(f);
      else if (e.isFile() && VIDEO_EXT.test(e.name)) {
        const st = await fs.stat(f);
        const rel = path.relative(seriesDir, f);
        if (st.size === 0) { c.empty.push(rel); continue; }
        if (!withProbe) continue;
        try {
          const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', f], { maxBuffer: 8 * 1024 * 1024 });
          const j = JSON.parse(stdout);
          const v = j.streams.find((x) => x.codec_type === 'video' && !x.disposition?.attached_pic);
          const a = j.streams.find((x) => x.codec_type === 'audio' && x.disposition?.default === 1) ?? j.streams.find((x) => x.codec_type === 'audio');
          const deep = /(10|12)(le|be)?$/.test(v?.pix_fmt ?? '');
          const mp4 = /mp4|mov/.test(j.format.format_name);
          const vOk = v && SAFE_V.has(v.codec_name) && !deep;
          const aOk = !a || SAFE_A.has(a.codec_name);
          if (vOk && aOk && mp4) c.direct++;
          else if (vOk && aOk) c.remux++;
          else if (vOk && MP4_V.has(v.codec_name) && MP4_A.has(a?.codec_name)) c.audioTranscode++;
          else if (vOk && MP4_V.has(v.codec_name)) c.audioTranscode++;
          else c.videoTranscode++;
        } catch { c.unreadable.push(rel); }
      }
    }
  };
  await walk(seriesDir);
  return c;
}

export async function auditSeries(seriesDir, opts = {}) {
  const name = path.basename(seriesDir);
  const out = { series: name, structure: { toMove: 0, problems: [] }, metadata: { present: false, missing: [], issues: [] }, artwork: { poster: false, backdrop: false, otherImages: [] }, compat: null };
  const plan = await buildPlan(seriesDir, { seasons: [], specials: [], skips: [] });
  out.structure.toMove = plan.items.filter((i) => i.from !== i.to).length;
  out.structure.problems = plan.problems;

  const entries = await fs.readdir(seriesDir, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => e.name);
  for (const f of files.filter((f) => IMG.test(f))) {
    if (/^poster\.(jpe?g|png|webp)$/i.test(f)) out.artwork.poster = true;
    else if (/^backdrop\.(jpe?g|png|webp)$/i.test(f)) out.artwork.backdrop = true;
    else out.artwork.otherImages.push(f);
  }
  out.compat = await compat(seriesDir, !!opts.compat);
  const metaFile = files.find((f) => f.toLowerCase() === 'metadata.json');
  if (metaFile) {
    out.metadata.present = true;
    try {
      const m = JSON.parse(await fs.readFile(path.join(seriesDir, metaFile), 'utf8'));
      for (const k of ['title', 'description', 'year', 'genres', 'studio', 'language', 'sources']) if (m[k] === undefined || m[k] === null || (Array.isArray(m[k]) && !m[k].length)) out.metadata.missing.push(k);
      if (typeof m.description === 'string') {
        const n = m.description.trim().split(/\s+/).length;
        if (n < WORDS[0] || n > WORDS[1]) out.metadata.issues.push(`descripción de ${n} palabras (esperado ${WORDS[0]}–${WORDS[1]})`);
      }
      for (const k of ['episodeCount', 'episodes', 'seasons', 'seasonCount']) if (k in m) out.metadata.issues.push(`"${k}": los conteos se calculan por el escáner, no se guardan`);
    } catch {
      out.metadata.issues.push('metadata.json no es JSON válido (el servidor lo ignora)');
    }
  } else out.metadata.missing.push('metadata.json');
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const only = argv.find((a) => !a.startsWith('--'));
  const root = path.resolve(import.meta.dirname, '..', process.env.MEDIA_ROOT ?? 'media/serie');
  const dirs = (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('.') && (!only || e.name === only)).map((e) => path.join(root, e.name));
  const results = [];
  for (const d of dirs.sort()) results.push(await auditSeries(d, { compat: argv.includes('--compat') }));
  if (argv.includes('--json')) console.log(JSON.stringify(results, null, 2));
  else
    for (const r of results) {
      const pending = r.structure.toMove || r.structure.problems.length;
      console.log(`\n■ ${r.series}`);
      console.log(`  estructura : ${pending ? `${r.structure.toMove} por mover; ${r.structure.problems.length} problema(s)` : 'estándar ✓'}`);
      for (const p of r.structure.problems) console.log(`     - ${p}`);
      console.log(`  metadata   : ${r.metadata.present ? 'presente' : 'AUSENTE'}${r.metadata.missing.length ? `; faltan: ${r.metadata.missing.join(', ')}` : ' ✓'}`);
      for (const i of r.metadata.issues) console.log(`     - ${i}`);
      if (r.compat.empty.length) console.log(`  ARCHIVOS VACÍOS (0 bytes, no se pueden reproducir; ¿copia incompleta?): ${r.compat.empty.length} · p. ej. ${r.compat.empty[0]}`);
      if (argv.includes('--compat')) console.log(`  reproducción: directo ${r.compat.direct} · remux ${r.compat.remux} · audio→AAC ${r.compat.audioTranscode} · vídeo→H.264 ${r.compat.videoTranscode}${r.compat.unreadable.length ? ` · ilegibles ${r.compat.unreadable.length}` : ''}`);
      console.log(`  imágenes   : poster ${r.artwork.poster ? '✓' : '— (se genera)'} · backdrop ${r.artwork.backdrop ? '✓' : '— (se genera)'}${r.artwork.otherImages.length ? ` · otras: ${r.artwork.otherImages.join(', ')}` : ''}`);
    }
  const pendingAny = results.some((r) => r.structure.toMove || r.structure.problems.length || !r.metadata.present || r.metadata.issues.length);
  if (argv.includes('--strict') && pendingAny) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => (console.error('✗', e.message), process.exit(1)));
