import type { PlaybackResponse, PlaybackTrack } from '@contracts/playback';
import { X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

const SUB_SCALES: [string, number][] = [['Pequeño', 0.8], ['Normal', 1], ['Grande', 1.3]];
function applySubtitleScale(v: number) {
  document.documentElement.style.setProperty('--sub-scale', String(v));
}
export function loadSubtitleScale() {
  const v = Number(localStorage.getItem('novaplay.subScale') ?? 1);
  applySubtitleScale(v > 0 ? v : 1);
}

const MODE_LABEL: Record<PlaybackResponse['mode'], string> = {
  direct: 'Reproducción directa',
  remux: 'Formato adaptado (remux, sin recodificar)',
  'audio-transcode': 'Audio convertido a AAC',
  'video-transcode': 'Vídeo convertido a H.264',
};

const lang = (t: PlaybackTrack, n: number) => (t.language ? t.language.toUpperCase() : `Pista ${n + 1}`);
const trackLabel = (t: PlaybackTrack, n: number) => `${lang(t, n)}${t.title ? ` · ${t.title}` : ''} · ${t.codec.toUpperCase()}${t.channels ? ` ${t.channels === 2 ? 'estéreo' : t.channels === 1 ? 'mono' : `${t.channels} canales`}` : ''}`;
const mb = (n: number | null) => (n === null ? 'N/D' : `${(n / 1048576).toFixed(0)} MB`);

interface Props {
  res: PlaybackResponse;
  audio: number | null;
  subtitle: number | null;
  onAudio: (index: number) => void;
  onSubtitle: (index: number | null) => void;
  onClose: () => void;
}

/** Pistas de audio/subtítulos y detalles técnicos opcionales del reproductor. */
export function PlaybackPanel({ res, audio, subtitle, onAudio, onSubtitle, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, []);
  const s = res.source;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.keyCode === 10009 || e.keyCode === 461) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation(); // no saltar en el vídeo desde el panel
  };
  const row = (k: string, v: string | null) => (
    <div className="flex justify-between gap-4 py-1"><dt className="text-ink-400">{k}</dt><dd className="text-right tabular-nums">{v ?? 'N/D'}</dd></div>
  );
  const [scale, setScale] = useState(() => Number(localStorage.getItem('novaplay.subScale') ?? 1) || 1);
  const choice = (active: boolean, label: string, onClick: () => void, opts: { disabled?: boolean; auto?: boolean; hint?: string } = {}) => (
    <button
      type="button" data-focusable data-autofocus={opts.auto ? '' : undefined} disabled={opts.disabled} onClick={onClick} aria-pressed={active} title={opts.hint}
      className={`flex w-full items-center justify-between gap-3 rounded-[0.6rem] px-3 py-2 text-left text-body ${active ? 'bg-flix/25 ring-1 ring-flix-400' : 'bg-white/5 hover:bg-white/10'} disabled:opacity-40`}
    >
      <span className="min-w-0 truncate">{label}</span>{active && <span className="text-caption text-flix-300">Activa</span>}
    </button>
  );

  return (
    <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/60 p-page md:items-center" onClick={onClose} role="presentation">
      <div ref={ref} role="dialog" aria-label="Pistas y detalles técnicos" onKeyDown={onKey} onClick={(e) => e.stopPropagation()} className="max-h-[85vh] w-full max-w-[34rem] overflow-y-auto rounded-card bg-ink-900/95 p-5 shadow-lift ring-1 ring-white/10 backdrop-blur">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-title tracking-wide">Reproducción</h2>
          <button type="button" data-focusable onClick={onClose} className="btn btn-quiet btn-icon press" aria-label="Cerrar"><X /></button>
        </div>

        {s && s.audioTracks.length > 0 && (
          <section className="mb-4">
            <h3 className="eyebrow mb-2 text-ink-300">Audio</h3>
            <div className="space-y-1.5">{s.audioTracks.map((t, n) => <div key={t.index}>{choice(audio === t.index, trackLabel(t, n), () => onAudio(t.index), { auto: audio === t.index })}</div>)}</div>
            {s.audioTracks.length > 1 && <p className="mt-1.5 text-micro text-ink-400">Cambiar de pista prepara una versión compatible y conserva tu posición. El archivo original no se modifica.</p>}
          </section>
        )}

        {s && (
          <section className="mb-4">
            <h3 className="eyebrow mb-2 text-ink-300">Subtítulos</h3>
            <div className="space-y-1.5">
              {choice(subtitle === null, 'Sin subtítulos', () => onSubtitle(null))}
              {s.subtitleTracks.map((t, n) => (
                <div key={t.index}>{choice(subtitle === t.index, `${trackLabel(t, n)} · ${t.index >= 1000 ? 'archivo externo' : 'integrado'}`, () => onSubtitle(t.index), { disabled: !t.textual, hint: t.textual ? undefined : 'Subtítulos de imagen: no se pueden mostrar en el navegador' })}</div>
              ))}
              {s.subtitleTracks.length > 0 && (
                <div className="flex gap-1.5 pt-1" role="group" aria-label="Tamaño de subtítulos">
                  {SUB_SCALES.map(([l, v]) => (
                    <button key={l} type="button" data-focusable aria-pressed={scale === v} onClick={() => { setScale(v); localStorage.setItem('novaplay.subScale', String(v)); applySubtitleScale(v); }}
                      className={`flex-1 rounded-[0.6rem] px-2 py-1.5 text-caption ${scale === v ? 'bg-flix/25 ring-1 ring-flix-400' : 'bg-white/5 hover:bg-white/10'}`}>{l}</button>
                  ))}
                </div>
              )}
              {s.subtitleTracks.length === 0 && <p className="text-micro text-ink-400">Este archivo no incluye subtítulos seleccionables.</p>}
              <p className="text-micro text-ink-400">Los subtítulos grabados en la imagen del vídeo no se pueden desactivar ni mover.</p>
            </div>
          </section>
        )}

        <details className="rounded-[0.6rem] bg-white/5 px-3 py-2 text-caption">
          <summary className="cursor-pointer select-none py-1 text-body font-semibold" data-focusable>Detalles técnicos</summary>
          <dl className="mt-1">
            {row('Modo', MODE_LABEL[res.mode])}
            {row('Motivo', res.reason)}
            {row('Origen', s ? `${(s.container ?? '?').toUpperCase()} · ${(s.videoCodec ?? '?').toUpperCase()}${s.bitDepth && s.bitDepth > 8 ? ` ${s.bitDepth} bits` : ''}` : null)}
            {row('Resolución', s?.width && s.height ? `${s.width}×${s.height}${s.fps ? ` · ${s.fps.toFixed(2).replace(/\.?0+$/, '')} fps` : ''}` : null)}
            {row('Bitrate del archivo', s?.bitrate ? `${(s.bitrate / 1e6).toFixed(2)} Mbps` : null)}
            {row('Vídeo', res.video ? (res.video.action === 'copy' ? 'Copia sin recodificar' : `H.264 (${res.video.encoder === 'h264_videotoolbox' ? 'hardware VideoToolbox' : res.video.encoder ?? 'software'})`) : 'Original')}
            {row('Audio', res.audio ? ({ copy: 'Copia sin recodificar', aac: 'AAC estéreo', none: 'Sin audio' }[res.audio.action]) : 'Original')}
            {res.mode !== 'direct' && row('Versión preparada', `${mb(res.variantBytes)}${res.cached ? ' · de la caché' : ''}`)}
          </dl>
        </details>
      </div>
    </div>
  );
}
