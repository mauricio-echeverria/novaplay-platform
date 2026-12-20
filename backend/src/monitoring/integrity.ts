import fs from 'node:fs/promises';
import path from 'node:path';
import type { IntegrityReport, IntegrityItem, IntegrityLevel } from '../contracts/admin.js';
import type { LibraryService } from '../library/library.service.js';
import { episodeKeyOf, type MetaFile } from '../library/metadata/MetadataStore.js';
import { sanitizeEpisode } from '../library/metadata/episodes.js';
import { missingEpisodes } from './libraryAdmin.js';
import { probeFile } from '../media/probe.js';

const LEVEL_RANK: Record<IntegrityLevel, number> = { healthy: 0, unknown: 1, warning: 2, critical: 3 };
const worst = (a: IntegrityLevel, b: IntegrityLevel): IntegrityLevel => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a);

async function jsonProblem(dir: string, f: MetaFile): Promise<string | null> {
  const file = path.join(dir, f === 'metadata' ? 'metadata.json' : 'episodes.json');
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    return null; // ausente: no es un error
  }
  try {
    const v = JSON.parse(text) as { episodes?: Record<string, unknown> };
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'no es un objeto JSON';
    if (f === 'episodes') {
      const bad = Object.entries(v.episodes ?? {}).filter(([, e]) => !sanitizeEpisode(e)).length;
      if (bad) return `${bad} entrada(s) descartadas por inválidas`;
    }
    return null;
  } catch {
    return 'JSON ilegible';
  }
}

export interface IntegrityOptions {
  /** Ejecuta ffprobe sobre episodios aún sin analizar (máx. `deepLimit`). Lento: solo bajo demanda. */
  deep?: boolean;
  deepLimit?: number;
  /** Detecciones previas para conservar «visto por primera vez» de los archivos dañados. */
  previous?: IntegrityReport | null;
  now?: () => number;
}

/**
 * Auditoría de integridad sobre el catálogo ya escaneado. Solo hace `stat`/`access` por archivo (barato) y, con `deep`,
 * ffprobe de los episodios sin análisis. Nunca modifica ni borra nada.
 */
export async function buildIntegrity(library: LibraryService, seriesDirOf: (id: string) => Promise<string | null>, opts: IntegrityOptions = {}): Promise<IntegrityReport> {
  const now = opts.now ?? Date.now;
  const t0 = performance.now();
  const prevSeen = new Map((opts.previous?.items ?? []).map((i) => [`${i.episodeId}:${i.kind}`, i.firstSeenAt]));
  const items: IntegrityItem[] = [];
  const perSeries: IntegrityReport['series'] = [];
  const totals = { detected: 0, valid: 0, playable: 0, unknown: 0, empty: 0, missing: 0, unreadable: 0, probeErrors: 0, noThumbnail: 0, duplicateNumbering: 0, missingEpisodes: 0, invalidMetadata: 0, probed: 0 };
  const tools = library.media.tools;
  let deepLeft = opts.deep && tools ? (opts.deepLimit ?? 200) : 0;

  // Series y películas se auditan con las mismas reglas (una película es un contenedor de un solo medio).
  const targets = [
    ...library.listSeries().map((s) => ({ id: s.id, name: s.name, seasons: library.getSeries(s.id)?.seasons, movie: false as boolean, incomplete: [] as string[] })),
    ...library.listMovies().map((m) => {
      const e = library.getEpisode(m.mediaId);
      const incomplete = [!m.description && 'sinopsis', !m.year && 'año', m.genres.length === 0 && 'géneros', !m.director && 'director', !m.originalTitle && 'título original'].filter(Boolean) as string[];
      return { id: m.id, name: `${m.title} (película)`, seasons: e ? [{ number: 1, episodes: [e] }] : undefined, movie: true as boolean, incomplete };
    }),
  ];
  for (const dto of targets) {
    const d = dto.seasons ? { seasons: dto.seasons } : undefined;
    if (!d) continue;
    let level: IntegrityLevel = 'healthy';
    const counts = { empty: 0, missing: 0, unreadable: 0, probeErrors: 0, noThumbnail: 0, duplicateNumbering: 0, missingEpisodes: 0, invalidMetadata: 0, unknown: 0 };
    const add = (e: { id: string; season: number; number: number; fileName: string }, kind: IntegrityItem['kind'], lvl: IntegrityLevel, message: string) => {
      level = worst(level, lvl);
      items.push({ seriesId: dto.id, series: dto.name, episodeId: e.id, code: episodeKeyOf(e.season, e.number), file: e.fileName, kind, level: lvl, message, firstSeenAt: prevSeen.get(`${e.id}:${kind}`) ?? now() });
    };
    for (const season of d.seasons) {
      for (const ep of season.episodes) {
        totals.detected++;
        const resolved = library.resolveEpisodeFile(ep.id);
        let state: 'ok' | 'bad' = 'ok';
        let size = ep.sizeBytes;
        if (!resolved) { counts.missing++; totals.missing++; state = 'bad'; add(ep, 'missing', 'critical', 'El archivo ya no existe en disco.'); }
        else {
          try {
            const st = await fs.stat(resolved.absPath);
            size = st.size;
            await fs.access(resolved.absPath, fs.constants.R_OK);
          } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            state = 'bad';
            if (code === 'ENOENT') { counts.missing++; totals.missing++; add(ep, 'missing', 'critical', 'El archivo ya no existe en disco.'); }
            else { counts.unreadable++; totals.unreadable++; add(ep, 'unreadable', 'critical', 'No se puede leer el archivo (permisos o disco).'); }
          }
          if (state === 'ok' && size === 0) { state = 'bad'; counts.empty++; totals.empty++; add(ep, 'empty', 'critical', 'Archivo de 0 bytes: la copia no terminó. Hay que recuperar el original.'); }
          if (state === 'ok' && !ep.media && deepLeft > 0 && tools) {
            deepLeft--;
            try {
              const info = await probeFile(tools, resolved.absPath, 15_000);
              if (!info.videoCodec) throw new Error('sin vídeo');
              totals.probed++;
            } catch {
              state = 'bad'; counts.probeErrors++; totals.probeErrors++;
              add(ep, 'probe-error', 'critical', 'FFprobe no pudo leer el contenedor: archivo dañado o truncado.');
            }
          } else if (state === 'ok' && ep.media && !ep.media.videoCodec) {
            state = 'bad'; counts.probeErrors++; totals.probeErrors++;
            add(ep, 'probe-error', 'warning', 'El archivo no contiene una pista de vídeo reconocible.');
          } else if (state === 'ok' && !ep.media) { counts.unknown++; totals.unknown++; }
          else if (ep.media) totals.probed++;
          if (state === 'ok' && !ep.thumbnailUrl) { counts.noThumbnail++; totals.noThumbnail++; add(ep, 'no-thumbnail', 'warning', 'Sin miniatura (se genera en segundo plano).'); }
        }
        if (state === 'ok') { totals.valid++; if (ep.media) totals.playable++; }
      }
    }
    for (const iss of library.getSeriesIssues(dto.id)) {
      if (iss.kind !== 'duplicate-episode' && iss.kind !== 'season-mismatch' && iss.kind !== 'no-episode-number' && iss.kind !== 'pending-classification') continue;
      counts.duplicateNumbering++; totals.duplicateNumbering++; level = worst(level, 'warning');
      items.push({ seriesId: dto.id, series: dto.name, episodeId: null, code: null, file: iss.file ?? null, kind: 'numbering', level: 'warning', message: iss.message, firstSeenAt: now() });
    }
    const gaps = dto.movie ? [] : missingEpisodes(d.seasons.map((s) => ({ number: s.number, numbers: s.episodes.map((e) => e.number) })));
    for (const g of gaps) {
      counts.missingEpisodes += g.numbers.length; totals.missingEpisodes += g.numbers.length; level = worst(level, 'warning');
      items.push({ seriesId: dto.id, series: dto.name, episodeId: null, code: null, file: null, kind: 'gap', level: 'warning', message: `Temporada ${g.season}: faltan los episodios ${g.numbers.join(', ')}.`, firstSeenAt: now() });
    }
    if (dto.incomplete.length) {
      counts.invalidMetadata++; totals.invalidMetadata++; level = worst(level, 'warning');
      items.push({ seriesId: dto.id, series: dto.name, episodeId: null, code: null, file: 'metadata.json', kind: 'invalid-metadata', level: 'warning', message: `Metadatos incompletos: faltan ${dto.incomplete.join(', ')}.`, firstSeenAt: now() });
    }
    const dir = await seriesDirOf(dto.id);
    if (dir) {
      for (const f of ['metadata', 'episodes'] as const) {
        const prob = await jsonProblem(dir, f);
        if (prob) { counts.invalidMetadata++; totals.invalidMetadata++; level = worst(level, 'warning'); items.push({ seriesId: dto.id, series: dto.name, episodeId: null, code: null, file: `${f}.json`, kind: 'invalid-metadata', level: 'warning', message: `${f}.json: ${prob}.`, firstSeenAt: now() }); }
      }
    }
    perSeries.push({ id: dto.id, name: dto.name, level, episodes: d.seasons.reduce((a, s) => a + s.episodes.length, 0), ...counts });
  }
  perSeries.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.name.localeCompare(b.name));
  items.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.series.localeCompare(b.series) || (a.code ?? '').localeCompare(b.code ?? ''));
  const overall = perSeries.reduce<IntegrityLevel>((l, s) => worst(l, s.level), 'healthy');
  return { generatedAt: now(), tookMs: Math.round(performance.now() - t0), deep: !!opts.deep, level: overall, totals, series: perSeries, items: items.slice(0, 1000), truncated: items.length > 1000 };
}
