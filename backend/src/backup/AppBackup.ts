import fs from 'node:fs/promises';
import path from 'node:path';
import type { LibraryService } from '../library/library.service.js';
import type { Db } from '../persistence/db.js';
import { sha256File } from '../monitoring/duplicates.js';

interface BackupManifest {
  format: 1;
  kind: 'novaplay-app-backup';
  createdAt: string;
  appVersion: string;
  /** Las copias de la aplicación NO incluyen vídeos: es configuración, metadatos y estado. */
  includesMedia: false;
  counts: { series: number; metadataFiles: number; episodesFiles: number; artworkFiles: number };
  files: Array<{ path: string; bytes: number; sha256: string }>;
  excluded: string[];
}

export interface BackupSummary { dir: string; name: string; files: number; bytes: number; createdAt: number }

const EXCLUDED = [
  'media/ (vídeos: se respaldan aparte)',
  'data/admin.json (hash de la contraseña de administración)',
  'data/playback-cache, data/thumbnails, data/media-info (regenerables)',
  'data/logs',
  'favoritos y progreso: viven en el navegador de cada dispositivo (localStorage), no en el servidor',
];

async function copyTree(src: string, dst: string, out: string[], base: string): Promise<void> {
  for (const e of await fs.readdir(src, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.')) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) await copyTree(s, d, out, base);
    else if (e.isFile()) {
      await fs.mkdir(path.dirname(d), { recursive: true });
      await fs.copyFile(s, d);
      out.push(path.relative(base, d).split(path.sep).join('/'));
    }
  }
}

/** Copia de la APLICACIÓN (no de los vídeos): metadatos, overrides de artwork, base de datos y configuración, con manifiesto SHA-256. */
export class AppBackup {
  constructor(private readonly o: { library: LibraryService; db: Db; mediaRoot: string; dataDir: string; backupsDir: string; config: unknown; version: string; seriesDir: (id: string) => Promise<string | null> }) {}

  async create(): Promise<BackupSummary> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `app-${stamp}`;
    const tmp = path.join(this.o.backupsDir, `.${name}.partial`);
    const final = path.join(this.o.backupsDir, name);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(tmp, { recursive: true });
    try {
      const rels: string[] = [];
      const counts = { series: 0, metadataFiles: 0, episodesFiles: 0, artworkFiles: 0 };
      // Series y películas: metadata.json/episodes.json de cada contenedor (los vídeos no se copian). Películas → movies/<carpeta>/.
      const containers = [...this.o.library.listSeries().map((s) => ({ id: s.id, top: 'series' })), ...this.o.library.listMovies().map((m) => ({ id: m.id, top: 'movies' }))];
      for (const s of containers) {
        const dir = await this.o.seriesDir(s.id);
        if (!dir) continue;
        counts.series++;
        for (const f of ['metadata.json', 'episodes.json'] as const) {
          const src = path.join(dir, f);
          if (!(await fs.stat(src).then((st) => st.isFile(), () => false))) continue;
          const dst = path.join(tmp, s.top, path.basename(dir), f);
          await fs.mkdir(path.dirname(dst), { recursive: true });
          await fs.copyFile(src, dst);
          rels.push(path.relative(tmp, dst).split(path.sep).join('/'));
          if (f === 'metadata.json') counts.metadataFiles++; else counts.episodesFiles++;
        }
      }
      const before = rels.length;
      await copyTree(path.join(this.o.dataDir, 'generated-artwork'), path.join(tmp, 'data', 'generated-artwork'), rels, tmp);
      await copyTree(path.join(this.o.dataDir, 'metadata-history'), path.join(tmp, 'data', 'metadata-history'), rels, tmp);
      counts.artworkFiles = rels.length - before;
      for (const extra of ['episode-metadata-progress.json']) {
        const src = path.join(this.o.dataDir, extra);
        if (await fs.stat(src).then(() => true, () => false)) { await fs.mkdir(path.join(tmp, 'data'), { recursive: true }); await fs.copyFile(src, path.join(tmp, 'data', extra)); rels.push(`data/${extra}`); }
      }
      await fs.mkdir(path.join(tmp, 'data'), { recursive: true });
      this.o.db.backupTo(path.join(tmp, 'data', 'novaplay.db'));
      rels.push('data/novaplay.db');
      await fs.mkdir(path.join(tmp, 'config'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'config', 'effective-config.json'), JSON.stringify(this.o.config, null, 2));
      rels.push('config/effective-config.json');
      const files: BackupManifest['files'] = [];
      let bytes = 0;
      for (const rel of rels.sort()) {
        const st = await fs.stat(path.join(tmp, rel));
        files.push({ path: rel, bytes: st.size, sha256: await sha256File(path.join(tmp, rel)) });
        bytes += st.size;
      }
      const manifest: BackupManifest = { format: 1, kind: 'novaplay-app-backup', createdAt: new Date().toISOString(), appVersion: this.o.version, includesMedia: false, counts, files, excluded: EXCLUDED };
      await fs.writeFile(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
      await fs.rename(tmp, final);
      return { dir: final, name, files: files.length, bytes, createdAt: Date.now() };
    } catch (e) {
      await fs.rm(tmp, { recursive: true, force: true });
      throw e;
    }
  }

  async list(): Promise<BackupSummary[]> {
    const out: BackupSummary[] = [];
    for (const e of await fs.readdir(this.o.backupsDir, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || !e.name.startsWith('app-')) continue;
      try {
        const m = JSON.parse(await fs.readFile(path.join(this.o.backupsDir, e.name, 'manifest.json'), 'utf8')) as BackupManifest;
        out.push({ dir: path.join(this.o.backupsDir, e.name), name: e.name, files: m.files.length, bytes: m.files.reduce((a, f) => a + f.bytes, 0), createdAt: Date.parse(m.createdAt) });
      } catch { /* copia incompleta */ }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }
}
