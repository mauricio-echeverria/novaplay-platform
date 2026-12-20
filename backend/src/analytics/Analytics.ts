import type { AnalyticsResponse } from '../contracts/admin.js';
import type { Db } from '../persistence/db.js';

export interface AnalyticsDeps {
  db: Db;
  seriesName: (seriesId: string) => string | null;
  isMovie?: (seriesId: string) => boolean;
  episodeLabel: (episodeId: string) => string | null;
  now?: () => number;
}

const DAY = 86_400_000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Analítica calculada solo desde eventos y reproducciones reales guardados en SQLite. El tiempo visto sale de las
 * posiciones del reproductor (no cuenta pausas ni saltos); "iniciada" y "completada" son cosas distintas.
 */
export class Analytics {
  constructor(private readonly d: AnalyticsDeps) {}

  compute(daysRaw: number): AnalyticsResponse {
    const days = Math.min(90, Math.max(1, Math.round(daysRaw) || 7));
    const now = (this.d.now ?? Date.now)();
    const from = now - days * DAY;
    const prevFrom = from - days * DAY;
    const db = this.d.db;

    const tot = db.get<{ w: number; c: number; done: number; bytes: number }>(
      'SELECT COALESCE(SUM(watched_s),0) AS w, COUNT(*) AS c, COALESCE(SUM(completed),0) AS done, COALESCE(SUM(bytes),0) AS bytes FROM playbacks WHERE started_at >= ?',
      from,
    ) ?? { w: 0, c: 0, done: 0, bytes: 0 };
    const prev = db.get<{ w: number; c: number }>('SELECT COALESCE(SUM(watched_s),0) AS w, COUNT(*) AS c FROM playbacks WHERE started_at >= ? AND started_at < ?', prevFrom, from);
    const hf = db.get<{ b: number; peak: number }>('SELECT COALESCE(SUM(hf_bytes),0) AS b, COALESCE(MAX(streams_max),0) AS peak FROM metrics_hour WHERE ts >= ?', Math.floor(from / 1000));
    const errors = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM events WHERE type = 'error' AND ts >= ?", from)?.c ?? 0;

    const isMovie = this.d.isMovie ?? (() => false);
    const topAll = db
      .all<{ series_id: string; w: number; c: number; done: number }>(
        'SELECT series_id, SUM(watched_s) AS w, COUNT(*) AS c, SUM(completed) AS done FROM playbacks WHERE started_at >= ? AND series_id IS NOT NULL GROUP BY series_id ORDER BY w DESC LIMIT 40',
        from,
      )
      .map((r) => ({ seriesId: r.series_id, name: this.d.seriesName(r.series_id) ?? 'Serie eliminada', hours: r2(r.w / 3600), plays: r.c, completed: r.done }));
    const kindRows = db.all<{ series_id: string; w: number; c: number }>('SELECT series_id, SUM(watched_s) AS w, COUNT(*) AS c FROM playbacks WHERE started_at >= ? AND series_id IS NOT NULL GROUP BY series_id', from);
    const byKind = { series: { hours: 0, plays: 0 }, movies: { hours: 0, plays: 0 } };
    for (const r of kindRows) { const k = isMovie(r.series_id) ? byKind.movies : byKind.series; k.hours += r.w / 3600; k.plays += r.c; }
    byKind.series.hours = r2(byKind.series.hours); byKind.movies.hours = r2(byKind.movies.hours);
    const topSeries = topAll.filter((s) => !isMovie(s.seriesId)).slice(0, 8);
    const topMovies = topAll.filter((s) => isMovie(s.seriesId)).slice(0, 8);
    const topEpisodes = db
      .all<{ episode_id: string; w: number; c: number }>(
        'SELECT episode_id, SUM(watched_s) AS w, COUNT(*) AS c FROM playbacks WHERE started_at >= ? AND episode_id IS NOT NULL GROUP BY episode_id ORDER BY w DESC LIMIT 8',
        from,
      )
      .map((r) => ({ episodeId: r.episode_id, label: this.d.episodeLabel(r.episode_id) ?? 'Episodio no disponible', hours: r2(r.w / 3600), plays: r.c }));
    const byDevice = db
      .all<{ device_id: string; w: number; c: number; custom_name: string | null; browser: string | null; os: string | null; device_type: string | null }>(
        `SELECT p.device_id, SUM(p.watched_s) AS w, COUNT(*) AS c, d.custom_name, d.browser, d.os, d.device_type
         FROM playbacks p LEFT JOIN devices d ON d.device_id = p.device_id WHERE p.started_at >= ? GROUP BY p.device_id ORDER BY w DESC LIMIT 10`,
        from,
      )
      .map((r) => ({ deviceId: r.device_id, name: r.custom_name ?? (r.browser ? `${r.browser} · ${r.os}` : 'Dispositivo'), type: r.device_type ?? 'unknown', hours: r2(r.w / 3600), plays: r.c }));

    const dayRows = new Map(
      db
        .all<{ d: string; w: number; c: number }>(
          "SELECT date(started_at/1000,'unixepoch','localtime') AS d, SUM(watched_s) AS w, COUNT(*) AS c FROM playbacks WHERE started_at >= ? GROUP BY d",
          from,
        )
        .map((r) => [r.d, r]),
    );
    const errRows = new Map(
      db.all<{ d: string; c: number }>("SELECT date(ts/1000,'unixepoch','localtime') AS d, COUNT(*) AS c FROM events WHERE type='error' AND ts >= ? GROUP BY d", from).map((r) => [r.d, r.c]),
    );
    const peakRows = new Map(
      db.all<{ d: string; p: number }>("SELECT date(ts,'unixepoch','localtime') AS d, MAX(streams_max) AS p FROM metrics_hour WHERE ts >= ? GROUP BY d", Math.floor(from / 1000)).map((r) => [r.d, r.p]),
    );
    const perDay: AnalyticsResponse['perDay'] = [];
    for (let i = days - 1; i >= 0; i--) {
      const t = new Date(now - i * DAY);
      const key = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
      const row = dayRows.get(key);
      perDay.push({ day: key, hours: r2((row?.w ?? 0) / 3600), plays: row?.c ?? 0, errors: errRows.get(key) ?? 0, peak: peakRows.get(key) ?? 0 });
    }
    const hourRows = new Map(
      db
        .all<{ h: string; w: number }>("SELECT strftime('%H', started_at/1000,'unixepoch','localtime') AS h, SUM(watched_s) AS w FROM playbacks WHERE started_at >= ? GROUP BY h", from)
        .map((r) => [Number(r.h), r.w]),
    );
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, hours: r2((hourRows.get(hour) ?? 0) / 3600) }));

    const recentErrors = db
      .all<{ ts: number; detail: string | null; series_id: string | null }>("SELECT ts, detail, series_id FROM events WHERE type='error' AND ts >= ? ORDER BY ts DESC LIMIT 10", from)
      .map((r) => ({ ts: r.ts, detail: r.detail ?? 'sin detalle', seriesId: r.series_id }));

    return {
      days,
      from,
      totals: {
        watchedHours: r2(tot.w / 3600),
        playbacksStarted: tot.c,
        playbacksCompleted: tot.done,
        errors,
        mediaBytes: tot.bytes,
        homeflixBytes: hf?.b ?? 0,
        peakConcurrent: hf?.peak ?? 0,
        trendPct: prev && prev.w > 0 ? r1(((tot.w - prev.w) / prev.w) * 100) : null,
      },
      topSeries,
      topMovies,
      byKind,
      topEpisodes,
      byDevice,
      perDay,
      byHour,
      recentErrors,
    };
  }

  /** Retención de eventos y reproducciones. */
  prune(eventDays: number, now = Date.now()): void {
    const cut = now - eventDays * DAY;
    this.d.db.run('DELETE FROM events WHERE ts < ?', cut);
    this.d.db.run('DELETE FROM playbacks WHERE started_at < ?', cut);
    this.d.db.run('DELETE FROM audit WHERE ts < ?', now - 180 * DAY);
  }
}
