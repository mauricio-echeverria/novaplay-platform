/** Contrato compartido (backend ⇄ frontend) de perfiles, favoritos y progreso sincronizado. Solo tipos. */

export const AVATARS = ['nova', 'star', 'moon', 'bolt', 'flame', 'leaf', 'wave', 'ghost', 'robot', 'cat', 'fox', 'crown'] as const;
export type AvatarKey = (typeof AVATARS)[number];

export interface ProfilePrefs {
  /** Código ISO 639-2/1 en minúsculas (p. ej. "jpn", "spa", "lat"). Se usa solo si el archivo trae esa pista. */
  audioLang?: string;
  subtitleLang?: string;
  subtitlesOn?: boolean;
  autoplay?: boolean;
  speed?: number;
  /** Cinema Experience: saltos automáticos (solo actúan sobre intervalos aprobados) y cuenta atrás del siguiente episodio. */
  autoSkipIntro?: boolean;
  autoSkipRecap?: boolean;
  autoSkipCredits?: boolean;
  /** Segundos de la cuenta atrás antes de pasar al siguiente episodio (3–30). */
  nextCountdown?: number;
}

/** Lo que ve cualquiera en la pantalla de selección: nunca incluye el PIN ni datos de actividad. */
export interface ProfilePublic {
  id: string;
  name: string;
  avatar: AvatarKey;
  color: string;
  hasPin: boolean;
}

export interface ProfileDetail extends ProfilePublic {
  prefs: ProfilePrefs;
  createdAt: number;
}

export interface ProgressDto {
  episodeId: string;
  seriesId: string;
  seriesName: string;
  season: number;
  number: number;
  title: string;
  position: number;
  duration: number;
  completed: boolean;
  /** Oculto de «Continuar viendo» (el progreso se conserva). */
  hidden: boolean;
  /** Hora del servidor del último cambio aceptado. */
  updatedAt: number;
  deviceId: string | null;
}

export interface ProfileState {
  profile: ProfileDetail;
  /** Contador del perfil: si no cambió, no hay nada nuevo que descargar. */
  rev: number;
  favorites: Array<{ seriesId: string; addedAt: number }>;
  progress: ProgressDto[];
}

export interface HistoryDto {
  id: number;
  episodeId: string;
  seriesId: string;
  seriesName: string;
  season: number;
  number: number;
  title: string;
  startedAt: number;
  lastAt: number;
  /** Tiempo realmente reproducido (sin pausas ni saltos). */
  watchedSeconds: number;
  completed: boolean;
}

export type ProgressEventType = 'play' | 'resume' | 'pause' | 'seek' | 'tick' | 'finish' | 'stop';

export interface ProgressResult {
  applied: boolean;
  /** superseded = otro dispositivo tomó el relevo de este episodio; stale = evento antiguo o repetido. */
  reason?: 'superseded' | 'stale' | 'coalesced' | 'ignored';
  progress?: ProgressDto;
}

export type ProgressAction = 'restart' | 'watched' | 'unwatched' | 'hide';

export interface LocalImport {
  favorites: string[];
  progress: Array<{ episodeId: string; position: number; duration: number; completed: boolean; updatedAt: number }>;
}

export interface ImportSummary {
  favorites: { new: number; existing: number; unknown: number };
  progress: { new: number; newer: number; keepServer: number; unknown: number };
  applied: boolean;
  alreadyImported: boolean;
}

export interface AdminProfileRow extends ProfilePublic {
  createdAt: number;
  archivedAt: number | null;
  favorites: number;
  progressEntries: number;
  historyEntries: number;
  lastActivity: number | null;
  devices: number;
}
