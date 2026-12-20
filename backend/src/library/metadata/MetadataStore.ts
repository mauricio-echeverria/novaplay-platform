import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../../errors.js';
import { movieId, movieKey, normalizeName, seriesId as makeSeriesId } from '../ids.js';
import type { EpisodeMetadata, SeriesMetadata } from '../types.js';
import { MAX_EPISODES_BYTES, sanitizeEpisode } from './episodes.js';
import { sanitizeMetadata } from './local.js';

/** Campos de metadata.json editables desde el panel. Los demás se conservan tal cual. */
const SERIES_FIELDS = ['title', 'originalTitle', 'description', 'genres', 'year', 'type', 'contentType', 'artworkTitle', 'studio', 'contentRating', 'director', 'country', 'releaseDate', 'language', 'status', 'alternativeTitles', 'sources'] as const;
const EPISODE_FIELDS = ['title', 'originalTitle', 'description', 'airDate', 'titleOrigin', 'preferredFile'] as const;
const KEY = /^S(\d{2,3})E(\d{2,4})$/;
const HISTORY_KEEP = 30;

export type MetaFile = 'metadata' | 'episodes';
const FILE_NAME: Record<MetaFile, string> = { metadata: 'metadata.json', episodes: 'episodes.json' };

export interface HistoryEntry {
  file: MetaFile;
  version: string;
  at: number;
  actor: string;
  /** El archivo no existía antes de este cambio. */
  absent: boolean;
  bytes: number;
}

type ImportClass = 'new' | 'changed' | 'same';
export interface ImportPreview {
  /** Cambios aplicables sin pisar nada. */
  add: Array<{ key: string; fields: string[] }>;
  /** Campos que ya tienen un valor distinto: solo se aplican con overwrite. */
  conflicts: Array<{ key: string; field: string; current: string; incoming: string }>;
  unchanged: number;
  /** Claves no válidas o que no existen en la biblioteca. */
  rejected: Array<{ key: string; reason: string }>;
}

export const episodeKeyOf = (season: number, number: number) => `S${String(season).padStart(2, '0')}E${String(number).padStart(2, '0')}`;

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * Lee y escribe metadata.json / episodes.json de una serie con las mismas validaciones que el escáner.
 * Cada escritura es atómica (tmp + rename), guarda antes una copia en `data/metadata-history/` y se serializa por serie.
 */
export class MetadataStore {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly mediaRoot: string, private readonly historyDir: string, private readonly now: () => number = Date.now, private readonly moviesRoot?: string) {}

  async seriesDir(id: string): Promise<string | null> {
    for (const e of await fs.readdir(this.mediaRoot, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory() && !e.name.startsWith('.') && makeSeriesId(normalizeName(e.name)) === id) return path.join(this.mediaRoot, e.name);
    }
    if (this.moviesRoot) {
      for (const e of await fs.readdir(this.moviesRoot, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory() && !e.name.startsWith('.') && movieId(movieKey(e.name)) === id) return path.join(this.moviesRoot, e.name);
      }
    }
    return null;
  }

  private serialize<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.locks.set(id, run.catch(() => undefined));
    return run;
  }

  private async readRaw(dir: string, f: MetaFile): Promise<{ raw: Record<string, unknown>; exists: boolean; text: string }> {
    const file = path.join(dir, FILE_NAME[f]);
    let text: string;
    try {
      const st = await fs.stat(file);
      if (st.size > MAX_EPISODES_BYTES) throw new HttpError(422, 'FILE_TOO_LARGE', `${FILE_NAME[f]} excede el tamaño permitido.`);
      text = await fs.readFile(file, 'utf8');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      return { raw: {}, exists: false, text: '' };
    }
    try {
      const v = JSON.parse(text) as unknown;
      if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('no es un objeto');
      return { raw: v as Record<string, unknown>, exists: true, text };
    } catch {
      throw new HttpError(422, 'INVALID_JSON', `${FILE_NAME[f]} existente no es JSON válido: corrígelo o restaura una versión antes de editar.`);
    }
  }

  private async atomicWrite(file: string, content: string): Promise<void> {
    const tmp = `${file}.${process.pid}.${this.now()}.tmp`;
    try {
      await fs.writeFile(tmp, content, { encoding: 'utf8', mode: 0o644 });
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }

  private histDir(id: string): string {
    return path.join(this.historyDir, id);
  }

  private async snapshot(id: string, f: MetaFile, exists: boolean, text: string, actor: string): Promise<void> {
    const dir = this.histDir(id);
    await fs.mkdir(dir, { recursive: true });
    const version = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
    const base = `${f}-${version}`;
    await fs.writeFile(path.join(dir, `${base}.json`), exists ? text : '', 'utf8');
    await fs.writeFile(path.join(dir, `${base}.meta`), JSON.stringify({ actor, absent: !exists, at: this.now() }), 'utf8');
    const all = (await fs.readdir(dir)).filter((n) => n.startsWith(`${f}-`) && n.endsWith('.json')).sort();
    for (const old of all.slice(0, Math.max(0, all.length - HISTORY_KEEP))) {
      await fs.rm(path.join(dir, old), { force: true });
      await fs.rm(path.join(dir, old.replace(/\.json$/, '.meta')), { force: true });
    }
  }

  async history(id: string): Promise<HistoryEntry[]> {
    const dir = this.histDir(id);
    const out: HistoryEntry[] = [];
    for (const n of await fs.readdir(dir).catch(() => [] as string[])) {
      const m = /^(metadata|episodes)-(.+)\.json$/.exec(n);
      if (!m) continue;
      const meta = JSON.parse(await fs.readFile(path.join(dir, n.replace(/\.json$/, '.meta')), 'utf8').catch(() => '{}')) as { actor?: string; absent?: boolean; at?: number };
      const st = await fs.stat(path.join(dir, n)).catch(() => null);
      out.push({ file: m[1] as MetaFile, version: m[2]!, at: meta.at ?? st?.mtimeMs ?? 0, actor: meta.actor ?? 'admin', absent: !!meta.absent, bytes: st?.size ?? 0 });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  // ---------- Serie ----------

  /** Aplica un parche a metadata.json. `null` borra el campo. Campos desconocidos del archivo se conservan. */
  updateSeries(id: string, patch: Record<string, unknown>, actor: string): Promise<{ changed: string[] }> {
    return this.serialize(id, async () => {
      const dir = await this.seriesDir(id);
      if (!dir) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
      const { raw, exists, text } = await this.readRaw(dir, 'metadata');
      const next = { ...raw };
      const changed: string[] = [];
      for (const [k, v] of Object.entries(patch)) {
        if (!(SERIES_FIELDS as readonly string[]).includes(k)) throw new HttpError(400, 'INVALID_FIELD', `Campo no editable: ${k}.`);
        if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) {
          if (k in next) { delete next[k]; changed.push(k); }
          continue;
        }
        const ok = sanitizeMetadata({ [k]: v }) as Record<string, unknown>;
        if (ok[k] === undefined) throw new HttpError(400, 'INVALID_VALUE', `Valor inválido para «${k}».`);
        if (JSON.stringify(next[k]) !== JSON.stringify(ok[k])) { next[k] = ok[k]; changed.push(k); }
      }
      if (changed.length === 0) return { changed };
      await this.snapshot(id, 'metadata', exists, text, actor);
      await this.atomicWrite(path.join(dir, FILE_NAME.metadata), `${JSON.stringify(next, null, 2)}\n`);
      return { changed };
    });
  }

  async readSeries(id: string): Promise<SeriesMetadata> {
    const dir = await this.seriesDir(id);
    if (!dir) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    const { raw } = await this.readRaw(dir, 'metadata');
    return sanitizeMetadata(raw);
  }

  // ---------- Episodios ----------

  async readEpisodes(id: string): Promise<{ episodes: Record<string, EpisodeMetadata>; sources: string[] }> {
    const dir = await this.seriesDir(id);
    if (!dir) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
    const { raw } = await this.readRaw(dir, 'episodes');
    const eps: Record<string, EpisodeMetadata> = {};
    const src = (raw.episodes ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(src)) {
      const e = sanitizeEpisode(v);
      if (e && KEY.test(k)) eps[k] = e;
    }
    return { episodes: eps, sources: Array.isArray(raw.sources) ? (raw.sources as unknown[]).filter((s): s is string => typeof s === 'string') : [] };
  }

  /** Valida un borrador contra los episodios REALES y clasifica cada campo (nuevo / conflicto / igual). Nunca escribe. */
  previewEpisodes(current: Record<string, EpisodeMetadata>, validKeys: Set<string>, incoming: Record<string, unknown>): ImportPreview & { accepted: Record<string, EpisodeMetadata> } {
    const out: ImportPreview & { accepted: Record<string, EpisodeMetadata> } = { add: [], conflicts: [], unchanged: 0, rejected: [], accepted: {} };
    for (const [key, raw] of Object.entries(incoming)) {
      if (!KEY.test(key)) { out.rejected.push({ key, reason: 'Clave inválida (usa S01E01).' }); continue; }
      if (!validKeys.has(key)) { out.rejected.push({ key, reason: 'No existe ese episodio en la biblioteca.' }); continue; }
      const e = sanitizeEpisode(raw);
      if (!e) { out.rejected.push({ key, reason: 'Sin datos válidos.' }); continue; }
      out.accepted[key] = e;
      const cur = current[key] ?? {};
      const fresh: string[] = [];
      let same = true;
      for (const f of EPISODE_FIELDS) {
        const nv = e[f];
        if (nv === undefined) continue;
        const cv = cur[f];
        if (cv === undefined) { fresh.push(f); same = false; } else if (cv !== nv) {
          same = false;
          out.conflicts.push({ key, field: f, current: String(cv).slice(0, 160), incoming: String(nv).slice(0, 160) });
        }
      }
      if (fresh.length) out.add.push({ key, fields: fresh });
      else if (same) out.unchanged++;
    }
    return out;
  }

  /**
   * Fusiona cambios en episodes.json. Por defecto solo rellena campos vacíos; `overwrite` autoriza a pisar valores existentes.
   * `changes[key] === null` elimina la entrada de ese episodio.
   */
  updateEpisodes(id: string, validKeys: Set<string>, changes: Record<string, unknown>, opts: { overwrite: boolean; sources?: string[] }, actor: string): Promise<{ written: number; skipped: number; rejected: ImportPreview['rejected'] }> {
    return this.serialize(id, async () => {
      const dir = await this.seriesDir(id);
      if (!dir) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
      const { raw, exists, text } = await this.readRaw(dir, 'episodes');
      const epsRaw = { ...((raw.episodes ?? {}) as Record<string, unknown>) };
      const rejected: ImportPreview['rejected'] = [];
      let written = 0, skipped = 0;
      for (const [key, val] of Object.entries(changes)) {
        if (!KEY.test(key) || !validKeys.has(key)) { rejected.push({ key, reason: 'No existe ese episodio en la biblioteca.' }); continue; }
        if (val === null) {
          if (key in epsRaw) { delete epsRaw[key]; written++; }
          continue;
        }
        const incoming = sanitizeEpisode(val);
        if (!incoming) { rejected.push({ key, reason: 'Sin datos válidos.' }); continue; }
        const cur = (typeof epsRaw[key] === 'object' && epsRaw[key] !== null ? epsRaw[key] : {}) as Record<string, unknown>;
        const merged: Record<string, unknown> = { ...cur };
        let touched = false;
        for (const f of EPISODE_FIELDS) {
          const nv = incoming[f];
          if (nv === undefined) continue;
          if (merged[f] === undefined || merged[f] === '' || (opts.overwrite && merged[f] !== nv)) { merged[f] = nv; touched = true; } else if (merged[f] !== nv) skipped++;
        }
        if (touched) { epsRaw[key] = clean(merged); written++; }
      }
      const sources = [...new Set([...(Array.isArray(raw.sources) ? (raw.sources as unknown[]).filter((s): s is string => typeof s === 'string') : []), ...(opts.sources ?? []).filter((u) => /^https?:\/\//i.test(u)).map((u) => u.slice(0, 300))])].slice(0, 20);
      if (written === 0 && sources.length === ((raw.sources as unknown[] | undefined)?.length ?? 0)) return { written, skipped, rejected };
      const ordered = Object.fromEntries(Object.entries(epsRaw).sort(([a], [b]) => a.localeCompare(b)));
      const next = { ...raw, ...(sources.length ? { sources } : {}), episodes: ordered };
      await this.snapshot(id, 'episodes', exists, text, actor);
      await this.atomicWrite(path.join(dir, FILE_NAME.episodes), `${JSON.stringify(next, null, 2)}\n`);
      return { written, skipped, rejected };
    });
  }

  /** Restaura una versión del historial. Antes guarda el estado actual (la restauración también se puede deshacer). */
  restore(id: string, f: MetaFile, version: string, actor: string): Promise<void> {
    return this.serialize(id, async () => {
      if (!/^[0-9TZ-]{10,40}$/.test(version)) throw new HttpError(400, 'INVALID_VERSION', 'Versión inválida.');
      const dir = await this.seriesDir(id);
      if (!dir) throw new HttpError(404, 'SERIES_NOT_FOUND', 'Serie no encontrada.');
      const src = path.join(this.histDir(id), `${f}-${version}.json`);
      const text = await fs.readFile(src, 'utf8').catch(() => null);
      if (text === null) throw new HttpError(404, 'VERSION_NOT_FOUND', 'Esa versión ya no existe.');
      const meta = JSON.parse(await fs.readFile(src.replace(/\.json$/, '.meta'), 'utf8').catch(() => '{}')) as { absent?: boolean };
      const cur = await this.readRaw(dir, f).catch(async () => ({ raw: {}, exists: true, text: await fs.readFile(path.join(dir, FILE_NAME[f]), 'utf8').catch(() => '') }));
      await this.snapshot(id, f, cur.exists, cur.text, actor);
      const target = path.join(dir, FILE_NAME[f]);
      if (meta.absent) await fs.rm(target, { force: true });
      else {
        try { JSON.parse(text); } catch { throw new HttpError(422, 'INVALID_JSON', 'La versión guardada no es JSON válido.'); }
        await this.atomicWrite(target, text);
      }
    });
  }
}
