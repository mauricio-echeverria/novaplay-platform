import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DuplicateReport, DuplicateStatus } from '../contracts/admin.js';
import type { LibraryService } from '../library/library.service.js';

interface HashEntry { size: number; mtimeMs: number; sha256: string }

export function sha256File(file: string, onBytes?: (n: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    s.on('data', (c) => { h.update(c); onBytes?.(c.length); });
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

/**
 * Detección de duplicados exactos bajo demanda: 1) agrupa por tamaño (sin leer contenido), 2) solo calcula SHA-256 de los
 * candidatos, 3) reutiliza hashes guardados por (ruta, tamaño, mtime). No borra nada. Un único análisis a la vez.
 */
export class DuplicateScanner {
  private hashes = new Map<string, HashEntry>();
  private loaded = false;
  private running: Promise<void> | null = null;
  private state: DuplicateStatus = { state: 'idle', progress: null, startedAt: null, report: null };

  constructor(private readonly library: LibraryService, private readonly cacheFile: string, private readonly reportFile: string, private readonly busy: () => boolean = () => false, private readonly now: () => number = Date.now) {}

  status(): DuplicateStatus {
    return this.state;
  }

  async loadLast(): Promise<void> {
    if (this.state.report) return;
    try {
      this.state = { ...this.state, report: JSON.parse(await fsp.readFile(this.reportFile, 'utf8')) as DuplicateReport };
    } catch {
      /* sin informe previo */
    }
  }

  start(): boolean {
    if (this.running) return false;
    this.running = this.run().catch((e) => { this.state = { ...this.state, state: 'failed', error: (e as Error).message }; }).finally(() => { this.running = null; });
    return true;
  }

  idle(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  private async loadCache() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      this.hashes = new Map(Object.entries(JSON.parse(await fsp.readFile(this.cacheFile, 'utf8')) as Record<string, HashEntry>));
    } catch {
      this.hashes = new Map();
    }
  }

  private async saveCache() {
    const tmp = `${this.cacheFile}.tmp`;
    await fsp.mkdir(path.dirname(this.cacheFile), { recursive: true });
    await fsp.writeFile(tmp, JSON.stringify(Object.fromEntries(this.hashes)));
    await fsp.rename(tmp, this.cacheFile);
  }

  private async run(): Promise<void> {
    const t0 = this.now();
    this.state = { state: 'running', progress: { hashedFiles: 0, totalFiles: 0, hashedBytes: 0, totalBytes: 0 }, startedAt: t0, report: this.state.report };
    await this.loadCache();
    type F = { episodeId: string; seriesId: string; series: string; code: string; rel: string; abs: string; size: number; mtimeMs: number; height: number | null; audio: string[] };
    const files: F[] = [];
    for (const dto of this.library.listSeries()) {
      const d = this.library.getSeries(dto.id);
      for (const ep of d?.seasons.flatMap((s) => s.episodes) ?? []) {
        const r = this.library.resolveEpisodeFile(ep.id);
        if (!r) continue;
        const st = await fsp.stat(r.absPath).catch(() => null);
        if (!st || st.size === 0) continue;
        files.push({ episodeId: ep.id, seriesId: dto.id, series: dto.name, code: `S${String(ep.season).padStart(2, '0')}E${String(ep.number).padStart(2, '0')}`, rel: ep.fileName, abs: r.absPath, size: st.size, mtimeMs: st.mtimeMs, height: ep.media?.height ?? null, audio: (ep.media?.audioTracks ?? []).map((t) => t.language ?? '?') });
      }
    }
    const bySize = new Map<number, F[]>();
    for (const f of files) bySize.set(f.size, [...(bySize.get(f.size) ?? []), f]);
    const candidates = [...bySize.values()].filter((g) => g.length > 1).flat();
    const pending = candidates.filter((f) => { const h = this.hashes.get(f.abs); return !(h && h.size === f.size && h.mtimeMs === f.mtimeMs); });
    const prog = { hashedFiles: 0, totalFiles: pending.length, hashedBytes: 0, totalBytes: pending.reduce((a, f) => a + f.size, 0) };
    this.state = { ...this.state, progress: prog };
    for (const f of pending) {
      while (this.busy()) await new Promise((r) => setTimeout(r, 2000)); // la reproducción tiene prioridad
      const sha = await sha256File(f.abs, (n) => { prog.hashedBytes += n; });
      this.hashes.set(f.abs, { size: f.size, mtimeMs: f.mtimeMs, sha256: sha });
      prog.hashedFiles++;
    }
    await this.saveCache();
    const groups = new Map<string, F[]>();
    for (const f of candidates) {
      const h = this.hashes.get(f.abs)!.sha256;
      groups.set(h, [...(groups.get(h) ?? []), f]);
    }
    const exact = [...groups.entries()].filter(([, g]) => g.length > 1).map(([sha256, g]) => ({
      sha256, size: g[0]!.size, reclaimableBytes: g[0]!.size * (g.length - 1),
      // Mismo contenido bajo episodios distintos suele ser una copia mal nombrada; bajo el mismo episodio, una copia sobrante.
      sameEpisode: new Set(g.map((x) => x.episodeId)).size === 1,
      files: g.map((x) => ({ episodeId: x.episodeId, series: x.series, code: x.code, file: x.rel })),
    })).sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
    // Versiones alternativas: mismo episodio con numeración duplicada pero archivos distintos.
    const numbering = this.library.getIssues().filter((i) => i.kind === 'duplicate-episode').map((i) => ({ series: i.series, file: i.file ?? null, message: i.message }));
    const report: DuplicateReport = {
      generatedAt: this.now(), tookMs: this.now() - t0, scannedFiles: files.length, candidateFiles: candidates.length,
      hashedFiles: pending.length, reusedHashes: candidates.length - pending.length, hashedBytes: prog.hashedBytes,
      exact, reclaimableBytes: exact.reduce((a, g) => a + g.reclaimableBytes, 0), numbering,
      note: 'Solo se consideran duplicados los archivos con contenido idéntico (SHA-256). Mismo nombre o misma duración no bastan. NovaPlay no borra nada.',
    };
    await fsp.mkdir(path.dirname(this.reportFile), { recursive: true });
    await fsp.writeFile(this.reportFile, JSON.stringify(report));
    this.state = { state: 'done', progress: prog, startedAt: t0, report };
  }
}
