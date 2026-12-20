/** Contrato compartido (backend ⇄ frontend) de Smart Skip. Solo tipos. */
export const SEGMENT_KINDS = ['recap', 'intro', 'credits'] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];
export type SegmentStatus = 'pending' | 'approved' | 'disabled';
export type SegmentSource = 'auto' | 'manual';

/** Lo que recibe el reproductor: solo intervalos aprobados. */
export interface PlayerSegment { kind: SegmentKind; start: number; end: number }

export interface SegmentDto {
  id: number;
  episodeId: string;
  kind: SegmentKind;
  start: number;
  end: number;
  source: SegmentSource;
  confidence: number | null;
  status: SegmentStatus;
  updatedAt: number;
}

export interface SegmentEpisodeDto {
  episodeId: string;
  season: number;
  number: number;
  title: string;
  durationSeconds: number | null;
  analyzed: boolean;
  analyzedAt: number | null;
  result: string | null;
  note: string | null;
  segments: SegmentDto[];
}

export interface SegmentSeriesRow {
  seriesId: string;
  name: string;
  episodes: number;
  analyzed: number;
  detected: number;
  pending: number;
  approved: number;
}

export interface SegmentJobState {
  running: boolean;
  waitingForPlayback: boolean;
  label: string | null;
  done: number;
  total: number;
  queued: number;
  startedAt: number | null;
  lastError: string | null;
}

export interface SmartSkipStats {
  introsDetected: number;
  pendingApproval: number;
  approved: number;
  manual: number;
  analyzedEpisodes: number;
  analysisSecondsTotal: number;
  analysisSecondsAvg: number | null;
  skipped: { intro: number; recap: number; credits: number };
  autoNextEpisode: number;
  nextEpisodeClicks: number;
  ambientActivations: number;
}

export interface SmartSkipOverview {
  ffmpegAvailable: boolean;
  job: SegmentJobState;
  stats: SmartSkipStats;
  series: SegmentSeriesRow[];
}
