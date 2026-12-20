import { Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, Square, Volume2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CommandResult, CommandType, ConnectDeviceDto } from '@contracts/connect';
import { Img } from '../components/Img';
import { apiUrl } from '../lib/api';
import { ConnectError, connectApi, subscribe } from '../lib/connectClient';
import { defaultDevice, remoteContext, remoteControls, remoteProgress } from '../lib/remoteView';
import { useProfileStore } from '../state/profile';

/** NovaPlay Remote: controla un cliente NovaPlay vinculado. Un solo SSE; los comandos son POST con confirmación real del televisor. */
export function RemotePage() {
  const { phase } = useProfileStore();
  const [devices, setDevices] = useState<ConnectDeviceDto[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [link, setLink] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [vol, setVol] = useState<number | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const noteTimer = useRef(0);

  useEffect(() => {
    if (phase !== 'active') return undefined;
    const sub = subscribe('controller', (e) => { if (e.type === 'devices') setDevices(e.devices); }, setLink);
    return () => sub.close();
  }, [phase]);

  const dev = devices ? devices.find((d) => d.id === sel) ?? defaultDevice(devices) : null;
  const say = (m: string) => { setNote(m); window.clearTimeout(noteTimer.current); noteTimer.current = window.setTimeout(() => setNote(''), 3500); };

  const send = useCallback(async (type: CommandType, params?: Record<string, unknown>) => {
    if (!dev) return;
    setBusy(true);
    try {
      const r: CommandResult = await connectApi.command(dev.id, type, params);
      if (r.status !== 'ok') say(r.message);
    } catch (e) { say(e instanceof ConnectError ? e.message : 'Error de red.'); }
    finally { setBusy(false); }
  }, [dev]);

  if (phase !== 'active') return <main className="mx-auto max-w-[26rem] px-page pt-24"><h1 className="font-display text-headline">NovaPlay Remote</h1><p className="mt-3 text-ink-300">Elige un perfil para controlar tus dispositivos. <Link to="/profile" className="underline">Perfiles</Link></p></main>;

  const p = dev?.player ?? null;
  const c = remoteControls(dev?.online ? p : null);
  const btn = 'press flex h-14 w-14 items-center justify-center rounded-full bg-ink-800 disabled:opacity-40';
  return (
    <main className="mx-auto w-full max-w-[26rem] px-page pb-24 pt-24">
      <h1 className="font-display text-headline">Remote</h1>
      {devices === null && <p className="mt-4 text-ink-300">Conectando…</p>}
      {devices?.length === 0 && <p className="mt-4 text-ink-300">No tienes dispositivos vinculados. En el televisor elige «Vincular dispositivo» y escanea el QR.</p>}
      {devices && devices.length > 0 && (
        <>
          <label className="mt-4 block text-caption text-ink-300">Dispositivo
            <select value={dev?.id ?? ''} onChange={(e) => setSel(e.target.value)} className="mt-1 h-12 w-full rounded-card bg-ink-800 px-3 text-body text-white">
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}{d.online ? '' : ' (sin conexión)'}</option>)}
            </select>
          </label>
          <p className="mt-2 text-micro text-ink-400" role="status">{link ? 'Conexión en vivo activa' : 'Reconectando con NovaPlay…'} · {dev?.online ? 'dispositivo conectado' : 'dispositivo sin conexión'}</p>
          {dev && !dev.online && <p className="mt-4 rounded-card bg-warn/10 px-4 py-3 text-caption text-warn">«{dev.name}» no está conectado. Abre NovaPlay en ese dispositivo.</p>}
          {dev?.online && p && p.state !== 'idle' && (
            <section className="mt-5">
              <div className="relative aspect-video w-full overflow-hidden rounded-card bg-ink-800">{p.posterUrl && <Img src={apiUrl(p.posterUrl)} fallback={null} />}</div>
              <p className="eyebrow mt-3 text-ink-400">{remoteContext(p)}</p>
              <p className="text-lead font-semibold">{p.title}</p>
              <input type="range" min={0} max={Math.max(1, Math.round(p.duration))} value={Math.round(scrub ?? p.position)} aria-label="Posición" disabled={!c.transport || busy}
                onChange={(e) => setScrub(Number(e.target.value))} onPointerUp={() => { if (scrub !== null) void send('seek', { position: scrub }); setScrub(null); }} onKeyUp={() => { if (scrub !== null) void send('seek', { position: scrub }); setScrub(null); }}
                className="mt-2 w-full" />
              <p className="text-caption tabular-nums text-ink-300">{remoteProgress(p)} · {p.state === 'playing' ? 'Reproduciendo' : p.state === 'paused' ? 'En pausa' : 'Cargando…'}</p>
              <div className="mt-4 flex items-center justify-center gap-3">
                {c.previous && <button type="button" className={btn} aria-label="Episodio anterior" onClick={() => void send('previous')}><SkipBack className="h-6 w-6 fill-current" /></button>}
                <button type="button" className={btn} aria-label="Retroceder 10 segundos" onClick={() => void send('seekBy', { delta: -10 })}><RotateCcw className="h-6 w-6" /></button>
                <button type="button" className="press flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full bg-white text-ink-950" aria-label={p.state === 'playing' ? 'Pausar' : 'Reproducir'} onClick={() => void send(p.state === 'playing' ? 'pause' : 'play')}>
                  {p.state === 'playing' ? <Pause className="h-8 w-8 fill-current" /> : <Play className="ml-1 h-8 w-8 fill-current" />}
                </button>
                <button type="button" className={btn} aria-label="Adelantar 10 segundos" onClick={() => void send('seekBy', { delta: 10 })}><RotateCw className="h-6 w-6" /></button>
                {c.next && <button type="button" className={btn} aria-label="Episodio siguiente" onClick={() => void send('next')}><SkipForward className="h-6 w-6 fill-current" /></button>}
              </div>
              <button type="button" className="btn btn-secondary mx-auto mt-4 flex h-11 px-6" onClick={() => void send('stop')}><Square className="h-4 w-4 fill-current" /> Detener en el televisor</button>
              {c.audio && (
                <label className="mt-4 block text-caption text-ink-300">Audio
                  <select value={p.audioSel ?? ''} onChange={(e) => void send('audio', { index: Number(e.target.value) })} className="mt-1 h-12 w-full rounded-card bg-ink-800 px-3 text-body text-white">
                    {p.audio.map((a) => <option key={a.index} value={a.index}>{a.label}</option>)}
                  </select>
                </label>
              )}
              {c.subtitles && (
                <label className="mt-4 block text-caption text-ink-300">Subtítulos
                  <select value={p.subtitleSel ?? ''} onChange={(e) => void send('subtitle', { index: e.target.value === '' ? null : Number(e.target.value) })} className="mt-1 h-12 w-full rounded-card bg-ink-800 px-3 text-body text-white">
                    <option value="">Sin subtítulos</option>
                    {p.subtitles.map((s) => <option key={s.index} value={s.index}>{s.label}</option>)}
                  </select>
                </label>
              )}
              {c.volume && (
                <label className="mt-4 block text-caption text-ink-300"><Volume2 className="mr-1 inline h-4 w-4" />Volumen del reproductor (no el del televisor)
                  <input type="range" min={0} max={100} value={Math.round((vol ?? p.volume) * 100)} onChange={(e) => setVol(Number(e.target.value) / 100)} onPointerUp={() => { if (vol !== null) void send('volume', { volume: vol }); setVol(null); }} onKeyUp={() => { if (vol !== null) void send('volume', { volume: vol }); setVol(null); }} className="mt-1 w-full" />
                </label>
              )}
            </section>
          )}
          {dev?.online && (!p || p.state === 'idle') && <p className="mt-5 text-ink-300">No hay nada reproduciéndose. Elige contenido y usa «Reproducir en otro dispositivo».</p>}
        </>
      )}
      {note && <p role="alert" className="mt-4 rounded-card bg-ink-800 px-4 py-3 text-caption">{note}</p>}
    </main>
  );
}
