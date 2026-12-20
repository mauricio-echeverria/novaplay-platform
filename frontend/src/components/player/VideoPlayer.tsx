import {
  ArrowLeft, FastForward, ListVideo, Maximize, Minimize, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, SlidersHorizontal, TriangleAlert, Volume2, VolumeX, WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, apiUrl, cinemaEvent } from '../../lib/api';
import { formatTime } from '../../lib/format';
import { hasRealTitle } from '../../lib/seriesMeta';
import { focusElement } from '../../lib/spatialNav';
import { pickTrack } from '../../lib/prefs';
import { profileStore } from '../../state/profile';
import { newPlaybackId, playbackEvent, setPlaybackSource, type PlayState } from '../../lib/telemetry';
import { getProgress, saveProgress } from '../../state/progress';
import type { EpisodeDto } from '../../types/api';
import { escalate, learnFailure } from '../../lib/capabilities';
import { MAX_RETRIES, OFFLINE_GIVE_UP_MS, STABLE_MS, STALL_PROBE_MS, classifyFailure, nextDelay, probeSource, resumePosition } from '../../lib/recovery';
import { PlaybackPanel, loadSubtitleScale } from './PlaybackPanel';
import { Slider } from './Slider';
import { HIDE_AFTER_MS, canAutoHide, hasEpisodeNav, nextAfterEnd, playerHeader } from '../../lib/playerChrome';
import { usePlayback } from './usePlayback';
import { useSmartSkip } from './useSmartSkip';
import { UpNextCard } from './UpNextCard';
import { EpisodePicker } from './EpisodePicker';
import { DEFAULT_COUNTDOWN, SKIP_LABEL, countdownLeft, missingBetween, remainingText, upNextVisible } from '../../lib/segments';
import { notifyPlayerChange, registerPlayerBridge, resolveOpen } from '../../lib/connectClient';
import type { CommandType, DeviceCap, PlayerSnapshot } from '@contracts/connect';
import type { PlaybackMode } from '@contracts/playback';

const SEEK_STEP = 10;
const SAVE_EVERY_MS = 5000;

interface Props {
  episode: EpisodeDto;
  onExit: () => void;
  onNavigate: (episodeId: string) => void;
  /** Ir a la ficha de la serie (independiente del historial). */
  onSeries: () => void;
}

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

function describeMediaError(video: HTMLVideoElement | null, episode: EpisodeDto): string {
  const ext = episode.extension.slice(1).toUpperCase();
  switch (video?.error?.code) {
    case 2:
      return 'Se interrumpió la conexión con el servidor. Comprueba la red e inténtalo de nuevo.';
    case 3:
      return `El archivo ${ext} está dañado o este dispositivo no puede decodificarlo, ni siquiera adaptado.`;
    case 4:
    default:
      return `Este dispositivo no pudo reproducir el formato ${ext}, ni siquiera adaptado por NovaPlay.`;
  }
}

const PREP_LABEL: Record<string, string> = { queued: 'Preparando vídeo…', remux: 'Adaptando formato…', audio: 'Adaptando audio…', video: 'Convirtiendo vídeo…' };
const etaText = (s: number) => (s < 90 ? `unos ${Math.max(5, Math.round(s / 5) * 5)} s` : `~${Math.round(s / 60)} min`);

export function VideoPlayer({ episode, onExit, onNavigate, onSeries }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Un <video> desmontado sigue descargando hasta que el GC lo recoge: se aborta la descarga explícitamente para que el servidor
  // deje de servir bytes a un reproductor ya cerrado (cierre del reproductor, cambio de episodio, cambio de pista).
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    const prev = videoRef.current;
    if (!el && prev) {
      try {
        prev.pause();
        prev.removeAttribute('src');
        prev.load();
      } catch {
        /* el elemento ya no es utilizable */
      }
    }
    videoRef.current = el;
  }, []);
  const containerRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const lastSave = useRef(0);
  const resumed = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forced, setForced] = useState(episode.playable);
  // Motor de reproducción: pista elegida, modo mínimo tras un fallo real y posición a conservar al cambiar de versión.
  const [audioSel, setAudioSel] = useState<number | undefined>(undefined);
  const [force, setForce] = useState<PlaybackMode | undefined>(undefined);
  const [subSel, setSubSel] = useState<number | null>(null);
  useEffect(() => { loadSubtitleScale(); }, []);
  const [panelOpen, setPanelOpen] = useState(false);
  const startAt = useRef<number | null>(null);
  const pendingLearn = useRef<{ kind: 'video' | 'audio' | 'containers'; value: string } | null>(null);
  // Recuperación de conexión: reintentos limitados (lib/recovery), misma posición, mismas pistas y modo.
  const [conn, setConn] = useState<'ok' | 'lost' | 'reconnecting' | 'unavailable'>('ok');
  const [attemptShown, setAttemptShown] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [planRefresh, setPlanRefresh] = useState(0);
  const attempts = useRef(0);
  const retryTimer = useRef<number | undefined>(undefined);
  const stableTimer = useRef<number | undefined>(undefined);
  const seekTimer = useRef<number | undefined>(undefined);
  const stallTimer = useRef<number | undefined>(undefined);
  const reconnectNote = useRef<string | null>(null);
  const offlineTimer = useRef<number | undefined>(undefined);
  const waitingOnline = useRef<(() => void) | null>(null);
  const recovering = useRef(false);
  const replanned = useRef(false);
  const wasPaused = useRef(false);
  const alive = useRef(true);
  const probeCtl = useRef<AbortController | null>(null);
  const openedAt = useRef(performance.now());
  const startupSent = useRef(false);
  const pb = usePlayback(episode.id, { audio: audioSel, force, refresh: planRefresh });
  const ready = pb.res?.status === 'ready' && !!pb.res.url;
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);

  // Identificador opaco de esta reproducción (telemetría local y atribución de bytes en /api/stream).
  const playbackId = useMemo(() => newPlaybackId(), [episode.id]);
  useEffect(() => {
    setAudioSel(undefined);
    setForce(undefined);
    setSubSel(null);
    setPanelOpen(false);
    startAt.current = null;
    pendingLearn.current = null;
  }, [episode.id]);
  // Preferencias del perfil (audio/subtítulos): una sola vez por episodio y solo con pistas que existen.
  const prefsApplied = useRef('');
  useEffect(() => {
    const src = pb.res?.source;
    const prefs = profileStore.get().profile?.prefs;
    if (!src || !prefs || prefsApplied.current === episode.id) return;
    prefsApplied.current = episode.id;
    if (audioSel === undefined) {
      const a = pickTrack(src.audioTracks, prefs.audioLang);
      if (a && a.index !== pb.res?.selectedAudio) setAudioSel(a.index);
    }
    if (prefs.subtitlesOn) {
      const s = pickTrack(src.subtitleTracks.filter((x) => x.textual), prefs.subtitleLang);
      if (s) setSubSel(s.index);
    }
  }, [pb.res?.source, episode.id]);
  // Subtítulos externos (.srt junto al vídeo): se activan solos una vez por episodio; si el usuario elige "Sin subtítulos" se respeta.
  const sidecarApplied = useRef('');
  useEffect(() => {
    const src = pb.res?.source;
    if (!src || sidecarApplied.current === episode.id) return;
    sidecarApplied.current = episode.id;
    const ext = src.subtitleTracks.filter((t) => t.index >= 1000 && t.textual);
    const pick = ext.find((t) => t.language === 'spa') ?? ext.find((t) => !t.language) ?? ext[0];
    if (pick) setSubSel((cur) => cur ?? pick.index);
  }, [pb.res?.source, episode.id]);
  const lastKnown = useRef<{ position: number; duration: number | null }>({ position: 0, duration: null });
  /** Última posición válida: la del reproductor (o el destino de un salto en curso); si no es fiable, la guardada. Nunca 0 por un error. */
  const resumeAt = () => {
    const v = videoRef.current;
    const live = v && !v.error && v.currentTime > 1 ? v.currentTime : null;
    return resumePosition(live ?? lastKnown.current.position, getProgress(episode.id)?.position, lastKnown.current.duration);
  };
  const everPlayed = useRef(false);
  const bufferReported = useRef(false);
  useEffect(() => {
    const read = () => {
      const v = videoRef.current;
      // Al desmontar el reproductor el <video> ya no existe: se conserva la última posición conocida (si no, el evento «stop» guardaría 0).
      if (v && Number.isFinite(v.currentTime) && startAt.current === null) lastKnown.current = { position: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : lastKnown.current.duration };
      if (!v) return { state: 'paused' as PlayState, position: lastKnown.current.position, duration: lastKnown.current.duration };
      const state: PlayState = !v ? 'paused' : v.ended ? 'ended' : v.paused ? 'paused' : v.readyState < 3 ? 'buffering' : 'playing';
      return { state, position: v?.currentTime ?? 0, duration: v && Number.isFinite(v.duration) ? v.duration : null };
    };
    everPlayed.current = false;
    bufferReported.current = false;
    setPlaybackSource({ playbackId, episodeId: episode.id, read });
    return () => {
      playbackEvent('stop');
      setPlaybackSource(null);
    };
  }, [playbackId, episode.id]);

  const isMovie = !!episode.movie;
  const navEnabled = hasEpisodeNav(episode);
  const header = playerHeader(episode);
  const code = isMovie ? 'Película' : episode.season === 0 ? `Especial ${episode.number}` : `T${episode.season} · E${episode.number}`;

  // Título real del siguiente episodio para la tarjeta "A continuación" (se pide una sola vez).
  const [nextEp, setNextEp] = useState<EpisodeDto | null>(null);
  useEffect(() => {
    if (!episode.nextEpisodeId || !navEnabled) return;
    let alive = true;
    api.getEpisode(episode.nextEpisodeId).then((n) => alive && setNextEp(n)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [episode.nextEpisodeId]);

  // Estado vigente para el temporizador de ocultamiento (buffering o menú abierto mantienen la interfaz visible).
  const bufferingRef = useRef(true);
  const menuRef = useRef(false);
  bufferingRef.current = buffering;
  menuRef.current = panelOpen;

  const showFlash = (text: string) => {
    setFlash(text);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 900);
  };

  // ── Progreso ────────────────────────────────────────────────────────────────
  const persist = useCallback(
    (ended = false) => {
      const v = videoRef.current;
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const position = ended ? v.duration : v.currentTime;
      const existing = getProgress(episode.id);
      if (position < 5 && !existing) return; // aperturas accidentales no ensucian el historial
      saveProgress({
        episodeId: episode.id,
        seriesId: episode.seriesId,
        seriesName: episode.seriesName,
        season: episode.season,
        number: episode.number,
        title: episode.title,
        position,
        duration: v.duration,
        updatedAt: Date.now(),
        completed: ended || position / v.duration >= 0.95,
      });
      lastSave.current = Date.now();
    },
    [episode],
  );

  useEffect(() => {
    const flush = () => persist();
    const onHide = () => document.visibilityState === 'hidden' && persist();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
      persist(); // al salir de la pantalla
    };
  }, [persist]);

  // ── Controles visibles / foco ───────────────────────────────────────────────
  const showControls = useCallback(() => {
    setControlsVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      const v = videoRef.current;
      if (v && canAutoHide({ playing: !v.paused, buffering: bufferingRef.current, menuOpen: menuRef.current })) {
        setControlsVisible(false);
        // Los controles ocultos no deben retener el foco: devolverlo a la superficie del reproductor.
        if (containerRef.current?.contains(document.activeElement) && document.activeElement !== containerRef.current) {
          containerRef.current.focus({ preventScroll: true });
        }
      }
    }, HIDE_AFTER_MS);
  }, []);

  useEffect(() => { showControls(); }, [buffering, panelOpen, showControls]);

  useEffect(() => {
    containerRef.current?.focus({ preventScroll: true });
    showControls();
    return () => {
      window.clearTimeout(hideTimer.current);
      window.clearTimeout(flashTimer.current);
    };
  }, [showControls]);

  // ── Acciones ────────────────────────────────────────────────────────────────
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => undefined);
    else v.pause();
  }, []);

  const seekTo = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.min(Math.max(0, t), v.duration);
    setCurrent(v.currentTime);
  }, []);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      seekTo(v.currentTime + delta);
      showFlash(delta > 0 ? `+${delta} s` : `${delta} s`);
    },
    [seekTo],
  );

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const doc = document as FsDoc;
    const el = containerRef.current as FsEl | null;
    if (!el) return;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      void (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
    } else {
      void (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.());
    }
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(!!((document as FsDoc).fullscreenElement || (document as FsDoc).webkitFullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  const goPrev = () => navEnabled && episode.previousEpisodeId && onNavigate(episode.previousEpisodeId);
  const goNext = () => navEnabled && episode.nextEpisodeId && onNavigate(episode.nextEpisodeId);

  // ── Cinema: Smart Skip, siguiente episodio con cuenta atrás, selector de episodios ──
  const [pickerOpen, setPickerOpen] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false); // «Ver créditos»
  const [upNextCancelled, setUpNextCancelled] = useState(false); // «Cancelar»: sin avance automático en este episodio
  const [upNextShownAt, setUpNextShownAt] = useState<number | null>(null);
  const [tickNow, setTickNow] = useState(() => Date.now());
  useEffect(() => { setPickerOpen(false); setUpNextDismissed(false); setUpNextCancelled(false); setUpNextShownAt(null); }, [episode.id]);
  const skipper = useSmartSkip({
    episodeId: episode.id, current, duration, videoRef, enabled: true,
    onEndsEpisode: (auto) => {
      // Omitir los créditos lleva al siguiente episodio; en salto automático solo si el perfil permite avanzar solo.
      if (navEnabled && episode.nextEpisodeId && (!auto || profileStore.get().profile?.prefs.autoplay !== false)) { if (auto) cinemaEvent('auto_next'); goNext(); }
      else if (videoRef.current && duration > 0) videoRef.current.currentTime = Math.max(0, duration - 0.5);
    },
  });

  // ── Teclado / mando a distancia ─────────────────────────────────────────────
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    showControls();
    const onSurface = e.target === e.currentTarget;
    const handled = () => e.preventDefault();

    // Teclas multimedia (también las del mando Hisense/VIDAA: 415 play, 19 pause, 417 FF, 412 REW)
    switch (e.key) {
      case 'MediaPlayPause': case 'MediaPlay': case 'MediaPause': handled(); togglePlay(); return;
      case 'MediaTrackNext': handled(); goNext(); return;
      case 'MediaTrackPrevious': handled(); goPrev(); return;
      case 'MediaFastForward': handled(); seekBy(SEEK_STEP * 3); return;
      case 'MediaRewind': handled(); seekBy(-SEEK_STEP * 3); return;
    }
    switch (e.keyCode) {
      case 415: handled(); if (videoRef.current?.paused) togglePlay(); return;
      case 19: handled(); if (!videoRef.current?.paused) togglePlay(); return;
      case 417: handled(); seekBy(SEEK_STEP * 3); return;
      case 412: handled(); seekBy(-SEEK_STEP * 3); return;
      case 413: handled(); onExit(); return;
    }

    if (e.key === 'f' || e.key === 'F') { handled(); toggleFullscreen(); return; }
    if (e.key === 'm' || e.key === 'M') { handled(); toggleMute(); return; }
    if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.keyCode === 10009 || e.keyCode === 461) {
      handled();
      onExit();
      return;
    }

    if (!onSurface) return; // sobre un botón/slider: Enter lo activa nativamente y las flechas navegan entre controles
    switch (e.key) {
      case ' ': case 'Enter': handled(); if (e.key === 'Enter' && skipper.active && !upNextShow) skipper.skip(skipper.active); else togglePlay(); break;
      case 'ArrowLeft': handled(); seekBy(-SEEK_STEP); break;
      case 'ArrowRight': handled(); seekBy(SEEK_STEP); break;
      case 'ArrowUp': case 'ArrowDown': {
        handled();
        const target = containerRef.current?.querySelector<HTMLElement>('[data-player-play]');
        if (target) focusElement(target);
        break;
      }
    }
  };

  // ── Vídeo ───────────────────────────────────────────────────────────────────
  const onLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    setDuration(v.duration);
    const speed = profileStore.get().profile?.prefs.speed;
    if (speed && speed !== 1) v.playbackRate = speed;
    if (startAt.current !== null) {
      // Cambio de pista o de versión: se conserva la posición exacta.
      v.currentTime = Math.min(startAt.current, Math.max(0, v.duration - 1));
      startAt.current = null;
      resumed.current = true;
      if (wasPaused.current) {
        wasPaused.current = false;
        v.pause();
      }
      return;
    }
    if (resumed.current) return;
    resumed.current = true;
    const saved = getProgress(episode.id);
    if (saved && !saved.completed && saved.position > 5 && saved.position < v.duration - 10) {
      v.currentTime = saved.position;
      showFlash(`Reanudando en ${formatTime(saved.position)}`);
    }
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    if (startAt.current === null) lastKnown.current = { position: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : lastKnown.current.duration };
    setCurrent(v.currentTime);
    if (v.buffered.length) {
      // buffer que contiene la posición actual
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) setBufferedEnd(v.buffered.end(i));
      }
    }
    if (Date.now() - lastSave.current > SAVE_EVERY_MS) persist();
  };

  const onEnded = () => {
    persist(true);
    playbackEvent('finish');
    // «Cancelar» en la tarjeta desactiva el avance automático solo en este episodio.
    const next = upNextCancelled ? null : nextAfterEnd(episode, profileStore.get().profile?.prefs.autoplay);
    if (next) { cinemaEvent('auto_next'); onNavigate(next); }
    else setControlsVisible(true);
  };

  const applyAudio = (i: number) => {
    setPanelOpen(false);
    if (i === (audioSel ?? pb.res?.selectedAudio)) return;
    // Si el <video> aún no está montado (cambio de pista encadenado) se conserva la posición pendiente: nunca se vuelve a 0.
    const t = videoRef.current ? videoRef.current.currentTime : (startAt.current ?? lastKnown.current.position);
    startAt.current = t > 1 ? t : null;
    setAudioSel(i);
  };

  // ── Recuperación de conexión ────────────────────────────────────────────────
  const giveUp = (why: string, message: string) => {
    window.clearTimeout(retryTimer.current);
    window.clearTimeout(offlineTimer.current);
    waitingOnline.current = null;
    setConn('ok');
    setError(message);
    playbackEvent('error', { message: `reconnect-failed: ${why}` });
  };
  const scheduleReconnect = (why: string) => {
    window.clearTimeout(retryTimer.current);
    window.clearTimeout(offlineTimer.current);
    window.clearTimeout(stableTimer.current);
    stableTimer.current = undefined;
    const delay = nextDelay(attempts.current);
    if (delay === null) {
      giveUp(why, 'No se pudo recuperar la conexión con NovaPlay después de varios intentos. Comprueba la red y vuelve a intentarlo.');
      return;
    }
    const v = videoRef.current;
    if (v) wasPaused.current = v.paused && !v.error;
    const run = () => {
      waitingOnline.current = null;
      window.clearTimeout(offlineTimer.current);
      attempts.current += 1;
      setAttemptShown(attempts.current);
      setConn('reconnecting');
      startAt.current ??= resumeAt(); // un destino pendiente (aún no aplicado por un intento fallido) no se recalcula
      reconnectNote.current = why; // se informa al servidor al recuperar (durante el corte la petición se perdería)
      setReloadNonce((n) => n + 1); // vuelve a pedir el mismo origen; audio, subtítulos y modo (estado) no cambian
    };
    if (navigator.onLine === false) {
      setConn('lost');
      waitingOnline.current = run;
      offlineTimer.current = window.setTimeout(() => giveUp('offline', 'Sin conexión de red. Recupera la conexión y vuelve a intentarlo.'), OFFLINE_GIVE_UP_MS);
    } else {
      setConn(attempts.current === 0 ? 'lost' : 'reconnecting');
      setAttemptShown(attempts.current + 1);
      retryTimer.current = window.setTimeout(run, delay);
    }
  };
  const retryNow = () => {
    window.clearTimeout(retryTimer.current);
    if (waitingOnline.current) waitingOnline.current();
    else if (attempts.current < MAX_RETRIES) {
      attempts.current += 1;
      setAttemptShown(attempts.current);
      setConn('reconnecting');
      startAt.current ??= resumeAt();
      reconnectNote.current = 'manual';
      setReloadNonce((n) => n + 1);
    }
  };
  useEffect(() => {
    alive.current = true;
    const onOnline = () => {
      if (waitingOnline.current) waitingOnline.current();
      else setConn((c) => (c === 'lost' && !videoRef.current?.error ? 'ok' : c));
    };
    const onOffline = () => {
      const v = videoRef.current;
      if (v && v.readyState < 3) setConn((c) => (c === 'ok' ? 'lost' : c));
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      alive.current = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      probeCtl.current?.abort();
      for (const t of [retryTimer, stableTimer, seekTimer, offlineTimer, stallTimer]) window.clearTimeout(t.current);
    };
  }, []);

  /** Atasco sin error del <video> (el navegador reintenta en silencio): si el origen no responde, se trata como corte de red. */
  const armStallWatch = () => {
    window.clearTimeout(stallTimer.current);
    stallTimer.current = window.setTimeout(async () => {
      const v = videoRef.current;
      const res = pb.res;
      if (!alive.current || !v || !res?.url || recovering.current || v.readyState >= 3 || document.visibilityState === 'hidden') return;
      probeCtl.current = new AbortController();
      let probe: 'network' | number = 'network';
      try {
        probe = navigator.onLine === false ? 'network' : await probeSource(`${apiUrl(res.url)}?pb=${playbackId}`, probeCtl.current.signal);
      } catch {
        return;
      }
      if (!alive.current || videoRef.current?.readyState === undefined || videoRef.current.readyState >= 3) return;
      if (probe === 'network' || (typeof probe === 'number' && probe >= 500)) {
        recovering.current = true;
        try { scheduleReconnect('stalled'); } finally { recovering.current = false; }
      } else armStallWatch(); // el origen responde: es lentitud, no un corte; se sigue vigilando
    }, STALL_PROBE_MS);
  };

  /** Error del <video>: se distingue corte de red / servidor / contenido no disponible / fallo de decodificación. */
  const handleVideoError = async () => {
    const res = pb.res;
    const code = videoRef.current?.error?.code;
    if (!res?.url || recovering.current) return;
    recovering.current = true;
    window.clearTimeout(stableTimer.current);
    stableTimer.current = undefined;
    try {
      const url = `${apiUrl(res.url)}?pb=${playbackId}`;
      probeCtl.current = new AbortController();
      let probe: 'network' | number = 'network';
      if (navigator.onLine !== false) {
        try {
          probe = await probeSource(url, probeCtl.current.signal);
        } catch {
          return; // desmontado durante la sonda
        }
      }
      if (!alive.current) return;
      const kind = classifyFailure(code, probe, url);
      if (kind === 'network' || kind === 'server') {
        scheduleReconnect(kind);
        return;
      }
      if (kind === 'replan' && !replanned.current) {
        replanned.current = true; // la variante adaptada fue expulsada de la caché: se pide un plan nuevo (una sola vez)
        startAt.current = resumeAt();
        setPlanRefresh((n) => n + 1);
        return;
      }
      if (kind === 'unavailable' || kind === 'replan') {
        setConn('unavailable');
        setError('Este contenido ya no está disponible en el servidor. Puede que se haya movido o eliminado.');
        playbackEvent('error', { message: `unavailable: HTTP ${typeof probe === 'number' ? probe : '?'}` });
        return;
      }
      // 'decode': el origen responde bien pero este dispositivo no lo reproduce → se escala el modo del motor.
      const next = res.engine.available ? escalate(res.mode) : null;
      if (next) {
        // Fallo real de reproducción: se recuerda (si la alternativa funciona) y se pasa al siguiente modo conservando la posición.
        startAt.current = resumeAt();
        const audio = res.source?.audioTracks.find((a) => a.index === res.selectedAudio)?.codec;
        pendingLearn.current =
          res.mode === 'direct' && res.source?.container ? { kind: 'containers', value: res.source.container }
          : res.mode === 'remux' && audio ? { kind: 'audio', value: audio }
          : res.mode === 'audio-transcode' && res.source?.videoCodec ? { kind: 'video', value: res.source.videoCodec } : null;
        setForce(next);
        return;
      }
      setError(describeMediaError(videoRef.current, episode));
      playbackEvent('error', { message: `MediaError ${code ?? '?'}` });
    } finally {
      recovering.current = false;
    }
  };

  // ── NovaPlay Remote: el celular vinculado controla este reproductor (mismo motor; solo se aceptan comandos que existen aquí) ──
  const live = useRef({ goNext, goPrev, applyAudio, showControls, pb, audioSel, subSel, navEnabled, episode, onExit });
  live.current = { goNext, goPrev, applyAudio, showControls, pb, audioSel, subSel, navEnabled, episode, onExit };
  useEffect(() => {
    const tracks = () => live.current.pb.res?.source;
    const label = (t: { language: string | null; title: string | null }, n: number) => `${t.language ? t.language.toUpperCase() : `Pista ${n + 1}`}${t.title ? ` · ${t.title}` : ''}`;
    registerPlayerBridge({
      snapshot: (): PlayerSnapshot => {
        const v = videoRef.current;
        const { episode: ep, navEnabled: nav, pb: p, audioSel: a, subSel: sb } = live.current;
        const src = tracks();
        const audio = (src?.audioTracks ?? []).map((t, n) => ({ index: t.index, label: label(t, n) }));
        const subtitles = (src?.subtitleTracks ?? []).filter((t) => t.textual).map((t, n) => ({ index: t.index, label: `${label(t, n)} · ${t.index >= 1000 ? 'externo' : 'integrado'}` }));
        const caps: DeviceCap[] = ['volume'];
        if (audio.length > 1) caps.push('audio');
        if (subtitles.length) caps.push('subtitles');
        if (nav && ep.nextEpisodeId) caps.push('next');
        if (nav && ep.previousEpisodeId) caps.push('previous');
        return {
          episodeId: ep.id, state: !v || v.readyState < 3 ? 'buffering' : v.paused ? 'paused' : 'playing', position: v?.currentTime ?? 0, duration: v && Number.isFinite(v.duration) ? v.duration : 0,
          title: ep.title, seriesName: ep.seriesName, season: ep.movie ? null : ep.season, number: ep.movie ? null : ep.number, movie: !!ep.movie,
          posterUrl: ep.thumbnailUrl, hasNext: nav && !!ep.nextEpisodeId, hasPrevious: nav && !!ep.previousEpisodeId,
          audio, audioSel: a ?? p.res?.selectedAudio ?? null, subtitles, subtitleSel: sb, volume: v?.volume ?? 1, caps,
        };
      },
      exec: async (type: CommandType, params) => {
        const v = videoRef.current;
        const L = live.current;
        L.showControls();
        if (type === 'stop') { v?.pause(); onSeries(); return 'ok'; } // detener = salir del reproductor a la ficha del contenido (no «atrás» en el historial)
        const needVideo = ['play', 'pause', 'seekBy', 'seek', 'volume'];
        if (needVideo.includes(type) && !v) return 'unsupported';
        switch (type) {
          case 'play': await v!.play(); return 'ok';
          case 'pause': v!.pause(); return 'ok';
          case 'seekBy': seekBy(Number(params.delta)); return 'ok';
          case 'seek': seekTo(Number(params.position)); return 'ok';
          case 'volume': v!.volume = Number(params.volume); v!.muted = v!.volume === 0; return 'ok';
          case 'next': if (!L.navEnabled || !L.episode.nextEpisodeId) return 'unsupported'; L.goNext(); return 'ok';
          case 'previous': if (!L.navEnabled || !L.episode.previousEpisodeId) return 'unsupported'; L.goPrev(); return 'ok';
          case 'audio': {
            const i = Number(params.index);
            if (!tracks()?.audioTracks.some((t) => t.index === i)) return 'Esa pista de audio no existe en este vídeo.';
            L.applyAudio(i);
            return 'ok';
          }
          case 'subtitle': {
            if (params.index === null) { setSubSel(null); return 'ok'; }
            const i = Number(params.index);
            if (!tracks()?.subtitleTracks.some((t) => t.index === i && t.textual)) return 'Esa pista de subtítulos no se puede mostrar.';
            setSubSel(i);
            return 'ok';
          }
          default: return 'unsupported';
        }
      },
    });
    return () => registerPlayerBridge(null);
  }, [episode.id, seekBy, seekTo]);
  useEffect(() => { notifyPlayerChange(); }, [playing, buffering, audioSel, subSel, volume, episode.id, ready]);

  // Autoplay: si el navegador lo bloquea se avisa (y se informa al celular) y se ofrece un botón claro; nunca se da por iniciado sin estarlo.
  const [tapToPlay, setTapToPlay] = useState(false);
  useEffect(() => {
    if (!ready) return undefined;
    const t = window.setTimeout(() => {
      const v = videoRef.current;
      if (!v || everPlayed.current || !v.paused) return;
      v.play().catch((e: unknown) => {
        if ((e as DOMException)?.name !== 'NotAllowedError') return;
        setTapToPlay(true);
        resolveOpen(episode.id, 'blocked', 'El navegador del televisor bloqueó el inicio automático. Pulsa Reproducir en el televisor o en el control remoto.');
      });
    }, 4000);
    return () => window.clearTimeout(t);
  }, [ready, episode.id]);

  const showBlocked = !episode.playable && !forced;
  const frac = duration > 0 ? current / duration : 0;
  const failed = !!error || !!pb.error;
  const ui = controlsVisible && !showBlocked && !failed;
  useEffect(() => {
    if (failed || showBlocked) resolveOpen(episode.id, 'error', failed ? (error ?? pb.error ?? 'No se pudo reproducir este contenido.') : `Formato ${episode.extension.slice(1).toUpperCase()} no compatible con este dispositivo.`);
  }, [failed, showBlocked]);
  useEffect(() => { liftCues(videoRef.current, ui); }, [ui, subSel]);
  const upNextShow = upNextVisible({ hasNext: navEnabled && !!episode.nextEpisodeId, isMovie, current, duration, credits: skipper.credits, dismissed: upNextDismissed });
  useEffect(() => { if (upNextShow) setUpNextShownAt((t) => t ?? Date.now()); else setUpNextShownAt(null); }, [upNextShow]);
  useEffect(() => {
    if (!upNextShow) return undefined;
    const id = window.setInterval(() => setTickNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [upNextShow]);
  const prefsNow = profileStore.get().profile?.prefs;
  const countdownTotal = Math.min(30, Math.max(3, prefsNow?.nextCountdown ?? DEFAULT_COUNTDOWN));
  const cdLeft = upNextShow && skipper.credits ? countdownLeft({ autoplay: prefsNow?.autoplay, cancelled: upNextCancelled, seconds: countdownTotal, shownAt: upNextShownAt, now: tickNow }) : null;
  // Sin créditos definidos la tarjeta muestra el tiempo restante real y el avance lo hace el final del vídeo (comportamiento previo).
  const cdShown = upNextShow && !skipper.credits && prefsNow?.autoplay !== false && !upNextCancelled ? Math.ceil(duration - current) : cdLeft;
  useEffect(() => {
    if (cdLeft === 0 && upNextShow && skipper.credits && !upNextCancelled) { cinemaEvent('auto_next'); goNext(); }
  }, [cdLeft, upNextShow]);
  const missingNote = upNextShow && nextEp ? missingBetween(episode, nextEp) : null;
  const rate = videoRef.current?.playbackRate ?? 1;
  const remaining = remainingText(current, duration, rate, new Date(tickNow));
  useEffect(() => { if (ui) setTickNow(Date.now()); }, [ui, Math.floor(current / 15)]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      data-focus-owner
      onKeyDown={onKeyDown}
      onMouseMove={showControls}
      onTouchStart={showControls}
      className={`fixed inset-0 z-[60] bg-black text-white outline-none ${controlsVisible || !playing ? '' : 'cursor-none'}`}
    >
      {!showBlocked && !failed && ready && (
        <video
          ref={attachVideo}
          src={`${apiUrl(pb.res!.url!)}?pb=${playbackId}${reloadNonce ? `&r=${reloadNonce}` : ''}`}
          className="absolute inset-0 h-full w-full bg-black object-contain"
          autoPlay
          playsInline
          preload="auto"
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
          onLoadedMetadata={onLoadedMetadata}
          onDurationChange={(e) => setDuration(e.currentTarget.duration)}
          onTimeUpdate={onTimeUpdate}
          onPlay={() => { setPlaying(true); setTapToPlay(false); showControls(); playbackEvent(everPlayed.current ? 'resume' : 'play'); everPlayed.current = true; }}
          onPause={(e) => { setPlaying(false); setControlsVisible(true); persist(); if (!e.currentTarget.ended) playbackEvent('pause'); }}
          onWaiting={(e) => { setBuffering(true); armStallWatch(); if (navigator.onLine === false) setConn((c) => (c === 'ok' ? 'lost' : c)); if (!bufferReported.current && everPlayed.current && !e.currentTarget.seeking) { bufferReported.current = true; playbackEvent('buffer'); } }}
          onCanPlay={() => { setBuffering(false); window.clearTimeout(stallTimer.current); }}
          onPlaying={() => { setBuffering(false); window.clearTimeout(stallTimer.current); setConn('ok'); bufferReported.current = false; resolveOpen(episode.id, 'ok');
            if (reconnectNote.current) { playbackEvent('reconnect', { message: reconnectNote.current, value: attempts.current }); reconnectNote.current = null; }
            if (!startupSent.current) { startupSent.current = true; playbackEvent('startup', { value: Math.round(performance.now() - openedAt.current) }); }
            if (attempts.current > 0 && stableTimer.current === undefined) stableTimer.current = window.setTimeout(() => { attempts.current = 0; replanned.current = false; stableTimer.current = undefined; }, STABLE_MS); if (pendingLearn.current) { learnFailure(pendingLearn.current.kind, pendingLearn.current.value); pendingLearn.current = null; } }}
          onSeeked={() => { window.clearTimeout(seekTimer.current); seekTimer.current = window.setTimeout(() => playbackEvent('seek'), 400); }}
          onVolumeChange={(e) => { setVolume(e.currentTarget.volume); setMuted(e.currentTarget.muted); }}
          onEnded={onEnded}
          onError={() => void handleVideoError()}
        >
          {subSel !== null && <track key={subSel} kind="subtitles" default onLoad={() => liftCues(videoRef.current, ui)} src={apiUrl(`/api/episodes/${episode.id}/subtitles/${subSel}.vtt`)} />}
        </video>
      )}

      {/* Bloqueo por formato / error de reproducción */}
      {(showBlocked || failed) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-page text-center">
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-warn/10"><TriangleAlert className="h-10 w-10 text-warn" /></span>
          <h1 className="mt-6 font-display text-headline">
            {showBlocked ? `Formato ${episode.extension.slice(1).toUpperCase()} no compatible` : conn === 'unavailable' ? 'Contenido no disponible' : 'No se puede reproducir este episodio'}
          </h1>
          <p className="mt-3 max-w-[40rem] text-lead text-ink-300">{error ?? pb.error ?? describeMediaError(null, episode)}</p>
          <p className="mt-3 text-caption text-ink-400">{episode.seriesName}{isMovie ? '' : ` · ${code}`} · {episode.fileName}</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button type="button" data-focusable data-autofocus ref={(el) => el?.focus()} onClick={onExit} className="btn btn-primary press">
              <ArrowLeft /> Volver
            </button>
            {!showBlocked && conn !== 'unavailable' && !pb.error && (
              <button type="button" data-focusable onClick={() => { attempts.current = 0; replanned.current = false; startAt.current = resumeAt(); setError(null); setConn('ok'); setReloadNonce((n) => n + 1); }} className="btn btn-secondary press">
                Reintentar
              </button>
            )}
            {showBlocked && (
              <button type="button" data-focusable onClick={() => setForced(true)} className="btn btn-secondary press">
                Intentar de todos modos
              </button>
            )}
            {navEnabled && episode.nextEpisodeId && (
              <button type="button" data-focusable onClick={goNext} className="btn btn-secondary press">
                Siguiente episodio <SkipForward />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Conexión perdida / reconectando: la posición, el audio y los subtítulos se conservan */}
      {!showBlocked && !failed && (conn === 'lost' || conn === 'reconnecting') && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/70 px-page text-center backdrop-blur-sm" role="alert" aria-live="assertive">
          <span className="flex h-20 w-20 items-center justify-center rounded-full bg-warn/10"><WifiOff className="h-10 w-10 text-warn" /></span>
          <h2 className="font-display text-headline">{conn === 'lost' ? 'Conexión perdida' : 'Reconectando…'}</h2>
          <p className="max-w-[36rem] text-lead text-ink-300">
            {conn === 'lost'
              ? navigator.onLine === false ? 'Este dispositivo no tiene red. Reanudaremos solos cuando vuelva.' : 'Se interrumpió la conexión con NovaPlay. Intentaremos reanudar automáticamente.'
              : `Intento ${Math.min(attemptShown, MAX_RETRIES)} de ${MAX_RETRIES}`}
          </p>
          <p className="text-caption tabular-nums text-ink-400">Volverás en {formatTime(startAt.current ?? resumeAt() ?? lastKnown.current.position)} con el mismo audio y subtítulos.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <button type="button" data-focusable data-autofocus ref={(el) => el?.focus()} onClick={retryNow} className="btn btn-primary press">Reintentar ahora</button>
            <button type="button" data-focusable onClick={onExit} className="btn btn-secondary press"><ArrowLeft /> Volver</button>
          </div>
        </div>
      )}

      {/* Estado de carga y avisos breves */}
      {!showBlocked && !failed && !ready && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-page text-center" role="status" aria-live="polite">
          <div className="h-14 w-14 animate-spin rounded-full border-[0.25rem] border-white/15 border-t-flix" />
          <p className="mt-6 text-lead font-semibold">{pb.res ? PREP_LABEL[pb.res.stage ?? 'queued'] : 'Preparando reproducción…'}</p>
          {pb.res?.progress != null && (
            <div className="mt-4 w-[min(22rem,80vw)]">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-flix" style={{ width: `${Math.round(pb.res.progress * 100)}%` }} /></div>
              <p className="mt-2 text-caption tabular-nums text-ink-300">{Math.round(pb.res.progress * 100)} %{pb.res.etaSeconds != null ? ` · quedan ${etaText(pb.res.etaSeconds)}` : ''}</p>
            </div>
          )}
          {pb.res && <p className="mt-3 max-w-[36rem] text-caption text-ink-400">{pb.res.reason}</p>}
        </div>
      )}
      {!showBlocked && !failed && ready && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {buffering && <div className="h-16 w-16 animate-spin rounded-full border-[0.25rem] border-white/15 border-t-flix" aria-label="Cargando" />}
          {flash && <div className="absolute top-[22%] rounded-pill bg-black/70 px-6 py-2.5 text-lead font-semibold tabular-nums backdrop-blur">{flash}</div>}
        </div>
      )}

      {tapToPlay && !playing && !showBlocked && !failed && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-black/55 text-center" role="alert">
          <p className="text-lead font-semibold">Pulsa Reproducir para iniciar</p>
          <button type="button" data-focusable data-autofocus ref={(el) => el?.focus()} onClick={togglePlay} className="btn btn-brand h-16 px-10 text-lead"><Play className="fill-current" /> Reproducir</button>
        </div>
      )}

      {/* Velos de legibilidad */}
      <Fade visible={ui} className="pointer-events-none absolute inset-x-0 top-0 h-[28%] min-h-[9rem] bg-[linear-gradient(to_bottom,rgba(0,0,0,0.85)_0%,rgba(0,0,0,0.6)_40%,rgba(0,0,0,0.25)_75%,transparent_100%)]" />
      <Fade visible={ui} className="pointer-events-none absolute inset-x-0 bottom-0 h-[38%] min-h-[13rem] bg-[linear-gradient(to_top,rgba(0,0,0,0.9)_0%,rgba(0,0,0,0.65)_45%,rgba(0,0,0,0.25)_80%,transparent_100%)]" />

      {/* Barra superior: volver + contexto */}
      <Fade visible={ui} className="absolute inset-x-0 top-0">
        <div className="flex items-center gap-4 px-page pt-[max(1.5rem,env(safe-area-inset-top))]">
          <button type="button" data-focusable onClick={onExit} className="btn btn-quiet btn-icon press" aria-label="Volver">
            <ArrowLeft className="h-[1.5rem] w-[1.5rem]" />
          </button>
          <div className="min-w-0">
            <p className="eyebrow truncate text-ink-300">{header.eyebrow}</p>
            <p className="mt-0.5 truncate text-lead font-semibold">{header.title}</p>
            {header.meta && <p className="mt-0.5 text-caption tabular-nums text-ink-400">{header.meta}</p>}
          </div>
          <div className="flex-1" />
          {!isMovie && (
            <button type="button" data-focusable onClick={() => setPickerOpen(true)} className="btn btn-quiet press" aria-label="Elegir episodio de la temporada">
              <ListVideo /> <span className="hidden md:inline">Episodios</span>
            </button>
          )}
          {pb.res?.source?.height ? <span className="chip chip-outline hidden md:inline-flex" title={pb.res.reason}>{pb.res.source.height >= 2000 ? '4K' : `${pb.res.source.height}p`}{pb.res.mode === 'direct' ? '' : ' · adaptado'}</span> : null}
        </div>
      </Fade>

      {/* Transporte central: grande y táctil */}
      {!showBlocked && !failed && ready && (
        <Fade visible={ui && !buffering} className="pointer-events-none absolute inset-0 flex items-center justify-center gap-[clamp(1.5rem,6vw,4rem)]">
          <button type="button" data-focusable onClick={() => seekBy(-SEEK_STEP)} className="pointer-events-auto press flex h-14 w-14 items-center justify-center rounded-full bg-black/35 backdrop-blur hover:bg-white/15" aria-label="Retroceder 10 segundos">
            <RotateCcw className="h-7 w-7" />
          </button>
          <button
            type="button"
            data-focusable
            data-player-play
            onClick={togglePlay}
            className="pointer-events-auto press flex h-20 w-20 items-center justify-center rounded-full bg-white/95 text-ink-950 shadow-lift hover:bg-white md:h-24 md:w-24"
            aria-label={playing ? 'Pausar' : 'Reproducir'}
          >
            {playing ? <Pause className="h-9 w-9 fill-current md:h-11 md:w-11" /> : <Play className="ml-1 h-9 w-9 fill-current md:h-11 md:w-11" />}
          </button>
          <button type="button" data-focusable onClick={() => seekBy(SEEK_STEP)} className="pointer-events-auto press flex h-14 w-14 items-center justify-center rounded-full bg-black/35 backdrop-blur hover:bg-white/15" aria-label="Adelantar 10 segundos">
            <RotateCw className="h-7 w-7" />
          </button>
        </Fade>
      )}

      {/* Smart Skip: solo dentro de un intervalo APROBADO; se oculta si ya se ofrece el siguiente episodio */}
      {skipper.active && !upNextShow && !showBlocked && !failed && ready && (
        <button
          type="button"
          data-focusable
          data-skip-button
          onClick={() => skipper.skip(skipper.active!)}
          className="press absolute bottom-[calc(8.5rem+env(safe-area-inset-bottom))] right-page z-10 inline-flex h-12 items-center gap-2 rounded-card bg-white/[0.92] px-6 text-body font-semibold text-ink-950 shadow-lift hover:bg-white"
        >
          <FastForward className="h-5 w-5 fill-current" /> {SKIP_LABEL[skipper.active.kind]}
        </button>
      )}

      {/* A continuación (solo si existe un siguiente episodio real; nunca en películas) */}
      {upNextShow && !showBlocked && !failed && ready && (
        <UpNextCard
          next={nextEp}
          countdown={cdShown}
          total={skipper.credits ? countdownTotal : Math.max(1, Math.ceil(duration - current))}
          note={missingNote}
          onPlay={() => { cinemaEvent('next_click'); goNext(); }}
          onCancel={() => setUpNextCancelled(true)}
          onKeepWatching={() => setUpNextDismissed(true)}
        />
      )}

      {/* Controles inferiores */}
      <Fade visible={ui} className="absolute inset-x-0 bottom-0">
        <div className="px-page pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center gap-4">
            <span className="w-[4.5rem] text-right text-caption font-semibold tabular-nums md:text-body">{formatTime(current)}</span>
            <div className="flex-1">
              <Slider
                value={frac}
                buffered={duration > 0 ? bufferedEnd / duration : 0}
                label="Progreso de reproducción"
                valueText={`${formatTime(current)} de ${formatTime(duration)}`}
                onSeekFraction={(f) => seekTo(f * duration)}
                onStep={(d) => seekBy(d * SEEK_STEP)}
              />
            </div>
            <span className="w-[4.5rem] text-caption font-semibold tabular-nums text-ink-300 md:text-body">{formatTime(duration)}</span>
            {remaining && <span className="hidden whitespace-nowrap text-caption tabular-nums text-ink-300 lg:block" aria-label={`Quedan ${remaining.left}, termina a las ${remaining.endsAt}`}>Quedan {remaining.left} · Termina {remaining.endsAt}</span>}
          </div>
          <div className="mt-2 flex items-center gap-1 md:gap-2">
            {navEnabled && (
              <>
            <button type="button" data-focusable onClick={goPrev} disabled={!episode.previousEpisodeId} className="btn btn-quiet btn-icon press" aria-label="Episodio anterior">
              <SkipBack className="fill-current" />
            </button>
            <button type="button" data-focusable onClick={goNext} disabled={!episode.nextEpisodeId} className="btn btn-quiet press px-3 md:px-4" aria-label="Siguiente episodio">
              <SkipForward className="fill-current" /> <span className="hidden md:inline">Siguiente</span>
            </button>
              </>
            )}
            <div className="flex-1" />
            <button type="button" data-focusable onClick={toggleMute} className="btn btn-quiet btn-icon press" aria-label={muted ? 'Activar sonido' : 'Silenciar'}>
              {muted || volume === 0 ? <VolumeX /> : <Volume2 />}
            </button>
            <input
              type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} data-focusable aria-label="Volumen"
              onChange={(e) => {
                const v = videoRef.current;
                if (!v) return;
                v.volume = Number(e.target.value);
                v.muted = v.volume === 0;
              }}
              className="player-range hidden w-28 md:block"
            />
            {pb.res && pb.res.source && (
              <button type="button" data-focusable onClick={() => setPanelOpen(true)} className="btn btn-quiet btn-icon press" aria-label="Pistas de audio, subtítulos y detalles técnicos">
                <SlidersHorizontal />
              </button>
            )}
            <button type="button" data-focusable onClick={toggleFullscreen} className="btn btn-quiet btn-icon press" aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}>
              {fullscreen ? <Minimize /> : <Maximize />}
            </button>
          </div>
        </div>
      </Fade>

      {pickerOpen && !isMovie && (
        <EpisodePicker episode={episode} onClose={() => { setPickerOpen(false); containerRef.current?.focus({ preventScroll: true }); }} onPick={(id) => { setPickerOpen(false); if (id !== episode.id) onNavigate(id); }} />
      )}

      {panelOpen && pb.res && (
        <PlaybackPanel
          res={pb.res}
          audio={audioSel ?? pb.res.selectedAudio}
          subtitle={subSel}
          onClose={() => { setPanelOpen(false); containerRef.current?.focus({ preventScroll: true }); }}
          onAudio={applyAudio}
          onSubtitle={setSubSel}
        />
      )}
    </div>
  );
}

/** Capa que se desvanece; oculta con visibility para que sus botones no reciban foco ni clics. */
function Fade({ visible, className = '', children }: { visible: boolean; className?: string; children?: ReactNode }) {
  return (
    <div
      className={`transition-[opacity,visibility] duration-base ${className}`}
      style={{ opacity: visible ? 1 : 0, visibility: visible ? 'visible' : 'hidden' }}
    >
      {children}
    </div>
  );
}

/** Sube las pistas de subtítulos de texto por encima de la barra inferior mientras es visible (no recorta ni mueve el vídeo). */
function liftCues(v: HTMLVideoElement | null, controlsUp: boolean) {
  if (!v) return;
  for (const tt of Array.from(v.textTracks)) {
    for (const cue of Array.from(tt.cues ?? []) as VTTCue[]) {
      if (controlsUp) {
        cue.snapToLines = false;
        cue.lineAlign = 'end';
        cue.line = 80;
      } else {
        cue.snapToLines = true;
        cue.lineAlign = 'start';
        cue.line = 'auto';
      }
    }
  }
}
