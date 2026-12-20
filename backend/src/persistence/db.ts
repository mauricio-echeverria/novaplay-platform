import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/** Esquema versionado con PRAGMA user_version: cada entrada se aplica una sola vez, en orden. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE metrics_minute (
    ts INTEGER PRIMARY KEY,            -- epoch s, inicio del minuto
    samples INTEGER NOT NULL,
    cpu_avg REAL, cpu_max REAL, proc_cpu REAL,
    mem_used_pct REAL, rss INTEGER, heap_used INTEGER,
    net_in_bps REAL, net_out_bps REAL,
    hf_out_bps REAL, hf_bytes INTEGER,
    streams_max INTEGER, sessions_max INTEGER, lag_ms REAL
  );
  CREATE TABLE metrics_hour (
    ts INTEGER PRIMARY KEY,
    samples INTEGER NOT NULL,
    cpu_avg REAL, cpu_max REAL, proc_cpu REAL,
    mem_used_pct REAL, rss INTEGER, heap_used INTEGER,
    net_in_bps REAL, net_out_bps REAL,
    hf_out_bps REAL, hf_bytes INTEGER,
    streams_max INTEGER, sessions_max INTEGER, lag_ms REAL
  );
  CREATE TABLE devices (
    device_id TEXT PRIMARY KEY, custom_name TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
    ip TEXT, user_agent TEXT, device_type TEXT, browser TEXT, os TEXT
  );
  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, type TEXT NOT NULL,
    device_id TEXT, session_id TEXT, playback_id TEXT, series_id TEXT, episode_id TEXT, detail TEXT
  );
  CREATE INDEX events_ts ON events(ts);
  CREATE INDEX events_type_ts ON events(type, ts);
  CREATE TABLE playbacks (
    playback_id TEXT PRIMARY KEY, device_id TEXT, session_id TEXT, series_id TEXT, episode_id TEXT,
    started_at INTEGER NOT NULL, last_at INTEGER NOT NULL, ended_at INTEGER,
    watched_s REAL NOT NULL DEFAULT 0, duration_s REAL, max_position REAL NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0, buffer_events INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0, end_reason TEXT
  );
  CREATE INDEX playbacks_started ON playbacks(started_at);
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ip TEXT, action TEXT NOT NULL, target TEXT, ok INTEGER NOT NULL, detail TEXT
  );
  CREATE INDEX audit_ts ON audit(ts);
  `,
  `
  -- Perfiles personales (Fase 5). Nada de esto sustituye a devices/playbacks (telemetría del Control Center).
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL, avatar TEXT NOT NULL, color TEXT NOT NULL,
    pin_hash TEXT,                       -- scrypt; NULL = sin PIN
    prefs TEXT NOT NULL DEFAULT '{}',    -- JSON validado
    rev INTEGER NOT NULL DEFAULT 0,      -- sube con cada cambio de favoritos/progreso (sincronización barata)
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
  );
  CREATE TABLE profile_favorites (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    series_id TEXT NOT NULL, added_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, series_id)
  );
  CREATE TABLE playback_progress (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    episode_id TEXT NOT NULL, series_id TEXT NOT NULL,
    position REAL NOT NULL DEFAULT 0, duration REAL,
    completed INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,          -- hora DEL SERVIDOR del último cambio aceptado
    device_id TEXT,
    playback_id TEXT, last_seq INTEGER NOT NULL DEFAULT 0,   -- propietario actual de la fila y su último evento
    PRIMARY KEY (profile_id, episode_id)
  );
  CREATE INDEX playback_progress_recent ON playback_progress(profile_id, updated_at);
  CREATE TABLE playback_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    playback_id TEXT NOT NULL, episode_id TEXT NOT NULL, series_id TEXT NOT NULL,
    device_id TEXT, started_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    watched_s REAL NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0,
    last_pos REAL, last_state TEXT, hidden INTEGER NOT NULL DEFAULT 0,
    UNIQUE (profile_id, playback_id)
  );
  CREATE INDEX playback_history_recent ON playback_history(profile_id, last_at);
  CREATE TABLE profile_sessions (
    token_hash TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
  );
  CREATE INDEX profile_sessions_profile ON profile_sessions(profile_id);
  CREATE TABLE device_profiles (
    device_id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE profile_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL, at INTEGER NOT NULL,
    favorites_added INTEGER NOT NULL, progress_applied INTEGER NOT NULL, progress_skipped INTEGER NOT NULL
  );
  `,
  `
  -- NovaPlay Connect: dispositivos vinculados (el token solo se guarda como hash). Las solicitudes de emparejamiento viven en memoria.
  CREATE TABLE paired_devices (
    id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL, kind TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, revoked_at INTEGER, preferred INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX paired_devices_profile ON paired_devices(profile_id);
  `,
  `
  -- Streaming Health: incidencias reales (no cancelaciones normales) y métricas por reproducción. Solo añade; no toca datos existentes.
  CREATE TABLE stream_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, code TEXT, message TEXT,
    device_id TEXT, playback_id TEXT, episode_id TEXT, route TEXT, detail TEXT
  );
  CREATE INDEX stream_incidents_ts ON stream_incidents(ts);
  ALTER TABLE playbacks ADD COLUMN startup_ms INTEGER;
  ALTER TABLE playbacks ADD COLUMN reconnects INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE playbacks ADD COLUMN cancelled_requests INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE playbacks ADD COLUMN mode TEXT;
  `,
  `
  -- Cinema Experience: Smart Skip (intervalos por episodio, detectados o manuales) y contadores reales. Solo añade tablas.
  CREATE TABLE media_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, episode_id TEXT NOT NULL, series_id TEXT NOT NULL,
    kind TEXT NOT NULL, start_s REAL NOT NULL, end_s REAL NOT NULL,
    source TEXT NOT NULL, confidence REAL, status TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (episode_id, kind)
  );
  CREATE INDEX media_segments_series ON media_segments(series_id);
  CREATE TABLE segment_analysis (
    episode_id TEXT PRIMARY KEY, series_id TEXT NOT NULL, season INTEGER NOT NULL, size_bytes INTEGER NOT NULL,
    analyzed_at INTEGER NOT NULL, duration_ms INTEGER NOT NULL, result TEXT NOT NULL, note TEXT
  );
  CREATE INDEX segment_analysis_series ON segment_analysis(series_id);
  CREATE TABLE cinema_stats (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name));
  `,
];

export type Row = Record<string, unknown>;

/** Envoltorio mínimo sobre node:sqlite (integrado en Node: sin dependencias nativas). */
export class Db {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(readonly file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    const current = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  get schemaVersion(): number {
    return (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  run(sql: string, ...params: SQLInputValue[]): void {
    if (this.closed) return;
    this.db.prepare(sql).run(...params);
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    if (this.closed) return [];
    return this.db.prepare(sql).all(...params) as T[];
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    if (this.closed) return undefined;
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  /** Agrupa escrituras en una única transacción (lotes). */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* ya revertida */
      }
      throw err;
    }
  }

  /** Copia consistente de la base (VACUUM INTO) sin detener las escrituras. */
  backupTo(dest: string): void {
    if (this.closed || this.file === ':memory:') throw new Error('Base de datos no respaldable.');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) throw new Error('El archivo de respaldo ya existe.');
    this.db.prepare('VACUUM INTO ?').run(dest);
  }

  sizeBytes(): number {
    if (this.file === ':memory:') return 0;
    let n = 0;
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        n += fs.statSync(this.file + suffix).size;
      } catch {
        /* no existe */
      }
    }
    return n;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch {
      /* ya cerrada */
    }
  }
}
