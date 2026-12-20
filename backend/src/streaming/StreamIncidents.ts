import type { Db } from '../persistence/db.js';

type IncidentKind = 'server-error' | 'player-error' | 'reconnect' | 'prepare-failed' | 'unavailable';
type IncidentSeverity = 'info' | 'warn' | 'error';

export interface Incident {
  id: number;
  ts: number;
  kind: IncidentKind;
  severity: IncidentSeverity;
  code: string | null;
  message: string | null;
  deviceId: string | null;
  playbackId: string | null;
  episodeId: string | null;
  route: string | null;
  detail: Record<string, unknown> | null;
}

export type IncidentInput = Partial<Omit<Incident, 'id' | 'ts' | 'kind' | 'severity'>> & { kind: IncidentKind; severity?: IncidentSeverity };

interface Row {
  id: number; ts: number; kind: string; severity: string; code: string | null; message: string | null;
  device_id: string | null; playback_id: string | null; episode_id: string | null; route: string | null; detail: string | null;
}

/**
 * Historial de incidencias REALES de streaming (SQLite). Las cancelaciones normales de los clientes NO se registran aquí:
 * solo se cuentan. Agrupa repeticiones idénticas consecutivas (mismo tipo/código/dispositivo en 30 s) para que un bucle
 * de fallos no inunde la tabla.
 */
export class StreamIncidents {
  private lastKey = '';
  private lastAt = 0;
  private lastId = 0;
  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {}

  record(i: IncidentInput): void {
    try {
      const ts = this.now();
      const key = `${i.kind}|${i.code ?? ''}|${i.deviceId ?? ''}|${i.playbackId ?? ''}`;
      if (key === this.lastKey && ts - this.lastAt < 30_000 && this.lastId) {
        this.db.run(`UPDATE stream_incidents SET detail = json_set(COALESCE(detail,'{}'), '$.repeats', COALESCE(json_extract(detail,'$.repeats'),1) + 1), ts = ? WHERE id = ?`, ts, this.lastId);
        this.lastAt = ts;
        return;
      }
      this.db.run(
        'INSERT INTO stream_incidents (ts, kind, severity, code, message, device_id, playback_id, episode_id, route, detail) VALUES (?,?,?,?,?,?,?,?,?,?)',
        ts, i.kind, i.severity ?? 'warn', i.code ?? null, i.message?.slice(0, 300) ?? null, i.deviceId ?? null, i.playbackId ?? null, i.episodeId ?? null, i.route ?? null,
        i.detail ? JSON.stringify(i.detail) : null,
      );
      this.lastKey = key;
      this.lastAt = ts;
      this.lastId = Number((this.db.get<{ id: number }>('SELECT last_insert_rowid() AS id') ?? { id: 0 }).id);
    } catch {
      /* la observabilidad nunca debe romper el streaming */
    }
  }

  list(limit = 100, sinceMs?: number): Incident[] {
    const rows = this.db.all<Row>('SELECT * FROM stream_incidents WHERE ts >= ? ORDER BY ts DESC LIMIT ?', sinceMs ?? 0, Math.min(500, Math.max(1, limit)));
    return rows.map((r) => ({
      id: r.id, ts: r.ts, kind: r.kind as IncidentKind, severity: r.severity as IncidentSeverity, code: r.code, message: r.message,
      deviceId: r.device_id, playbackId: r.playback_id, episodeId: r.episode_id, route: r.route, detail: r.detail ? (JSON.parse(r.detail) as Record<string, unknown>) : null,
    }));
  }

  countByKind(sinceMs: number): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of this.db.all<{ kind: string; n: number }>('SELECT kind, COUNT(*) AS n FROM stream_incidents WHERE ts >= ? GROUP BY kind', sinceMs)) out[r.kind] = r.n;
    return out;
  }

  prune(days: number): number {
    const cutoff = this.now() - days * 86_400_000;
    const n = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM stream_incidents WHERE ts < ?', cutoff)?.n ?? 0;
    if (n) this.db.run('DELETE FROM stream_incidents WHERE ts < ?', cutoff);
    return n;
  }
}
