import { Check, MonitorPlay, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import type { ConnectDeviceDto } from '@contracts/connect';
import { connectApi } from '../../lib/connectClient';
import { dismissNotice, isSelfReceiver, playRemote, setDestination, useDestination } from '../../state/destination';
import { useProfileStore } from '../../state/profile';

/** Icono de dispositivos en la navegación: elige dónde se reproduce (este dispositivo o un televisor vinculado). */
export function DeviceSelector() {
  const { phase } = useProfileStore();
  const { dest } = useDestination();
  const [devices, setDevices] = useState<ConnectDeviceDto[]>([]);
  const [open, setOpen] = useState(false);
  const self = isSelfReceiver();
  const active = phase === 'active' && !self;

  const load = useCallback(() => connectApi.devices().then((l) => {
    setDevices(l);
    if (dest && !l.some((d) => d.id === dest.id)) setDestination(null); // el dispositivo se desvinculó
    else if (dest) { const d = l.find((x) => x.id === dest.id); if (d && d.name !== dest.name) setDestination({ id: d.id, name: d.name }); }
  }).catch(() => undefined), [dest]);
  useEffect(() => {
    if (!active) return undefined;
    void load();
    const t = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(t);
  }, [active, load]);

  if (!active || (devices.length === 0 && !dest)) return null;
  const cur = dest ? devices.find((d) => d.id === dest.id) : null;
  return (
    <>
      <button type="button" data-focusable data-focus-key="nav-devices" onClick={() => { setOpen(true); void load(); }} aria-haspopup="dialog" aria-expanded={open}
        className={`btn btn-quiet h-10 gap-2 px-2.5 ${dest ? 'text-white' : ''}`} aria-label={dest ? `Reproduciendo en ${dest.name}. Cambiar destino` : 'Dispositivos: reproducir en otro dispositivo'} title="Destino de reproducción">
        <MonitorPlay className="h-5 w-5" />
        {dest && <span className="hidden max-w-[9rem] truncate text-caption font-semibold md:inline">{dest.name}{cur ? (cur.online ? ' · Conectado' : ' · Sin conexión') : ''}</span>}
        {dest && <span className={`h-2 w-2 rounded-full ${cur?.online ? 'bg-ok' : 'bg-warn'}`} aria-hidden="true" />}
      </button>
      {open && createPortal(
        <div role="dialog" aria-modal="true" aria-label="Destino de reproducción" className="fixed inset-0 z-[70] flex items-start justify-center bg-black/60 p-4 pt-20 md:justify-end md:pr-8" onClick={() => setOpen(false)}>
          <div className="w-full max-w-[22rem] rounded-card bg-ink-900 p-4 shadow-lift" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center"><h2 className="flex-1 text-lead font-bold">Reproducir en</h2><button type="button" data-focusable onClick={() => setOpen(false)} aria-label="Cerrar" className="btn btn-quiet btn-icon"><X /></button></div>
            <ul className="mt-3 space-y-1.5" role="radiogroup">
              <li><Opt selected={!dest} label="Este dispositivo" hint="Reproduce aquí" onPick={() => { setDestination(null); setOpen(false); }} /></li>
              {devices.map((d) => (
                <li key={d.id}><Opt selected={dest?.id === d.id} label={d.name} hint={d.online ? 'Conectado' : 'Sin conexión'} dot={d.online} disabled={!d.online && dest?.id !== d.id}
                  onPick={() => { setDestination({ id: d.id, name: d.name }); setOpen(false); }} /></li>
              ))}
            </ul>
            {dest && <button type="button" data-focusable onClick={() => { setDestination(null); setOpen(false); }} className="btn btn-secondary mt-3 h-11 w-full">Desconectar destino</button>}
            <p className="mt-3 text-micro text-ink-400">Nada se envía a un televisor sin que lo elijas aquí. <Link to="/remote" onClick={() => setOpen(false)} className="underline">Control remoto</Link> · <Link to="/profile" onClick={() => setOpen(false)} className="underline">Mis dispositivos</Link></p>
          </div>
        </div>, document.body)}
    </>
  );
}

function Opt({ selected, label, hint, dot, disabled, onPick }: { selected: boolean; label: string; hint: string; dot?: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} data-focusable disabled={disabled} onClick={onPick} className={`flex h-12 w-full items-center gap-3 rounded-card px-3 text-left disabled:opacity-40 ${selected ? 'bg-flix/20' : 'bg-ink-800 hover:bg-ink-700'}`}>
      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{label}</span><span className="block text-micro text-ink-300">{dot !== undefined && <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${dot ? 'bg-ok' : 'bg-ink-500'}`} />}{hint}</span></span>
      {selected && <Check className="h-5 w-5" />}
    </button>
  );
}

/** Resultado de enviar contenido al televisor: confirmación, reemplazo de una reproducción activa o error (sin caer en silencio a local). */
export function DestinationNotice() {
  const { notice } = useDestination();
  const navigate = useNavigate();
  // Confirmado el inicio real en el televisor: el teléfono pasa al control remoto (no reproduce nada).
  useEffect(() => {
    if (notice?.kind === 'ok' || notice?.kind === 'blocked') navigate('/remote');
  }, [notice, navigate]);
  useEffect(() => {
    if (notice?.kind !== 'ok' && notice?.kind !== 'blocked') return undefined;
    const t = window.setTimeout(dismissNotice, 7000);
    return () => window.clearTimeout(t);
  }, [notice]);
  if (!notice) return null;
  const box = 'fixed inset-x-4 bottom-[calc(var(--tabbar-h,4rem)+1rem)] z-[80] mx-auto max-w-[26rem] rounded-card bg-ink-900 p-4 shadow-lift ring-1 ring-white/10 md:bottom-8';
  return createPortal(
    <div role="alertdialog" aria-live="polite" className={box}>
      {notice.kind === 'ok' && <p className="font-semibold">Reproduciendo en «{notice.device}».</p>}
      {notice.kind === 'blocked' && <p role="alert">«{notice.device}» abrió el contenido, pero su navegador bloqueó el inicio automático. Pulsa Reproducir en el televisor o aquí en el control remoto.</p>}
      {notice.kind === 'busy' && (
        <>
          <p>«{notice.device}» está reproduciendo{notice.title ? ` «${notice.title}»` : ''}. ¿Reemplazarlo? Puede que otra persona lo esté viendo.</p>
          <div className="mt-3 flex gap-2"><button type="button" data-focusable data-autofocus className="btn btn-brand h-11 flex-1" onClick={() => void playRemote(notice.episodeId, true)}>Reemplazar</button><button type="button" data-focusable className="btn btn-secondary h-11 flex-1" onClick={dismissNotice}>Cancelar</button></div>
        </>
      )}
      {notice.kind === 'error' && (
        <>
          <p role="alert">{notice.message}</p>
          <div className="mt-3 flex gap-2"><Link to={`/watch/${notice.episodeId}`} data-focusable className="btn btn-secondary h-11 flex-1" onClick={() => { setDestination(null); }}>Reproducir aquí</Link><button type="button" data-focusable className="btn btn-quiet h-11 flex-1" onClick={dismissNotice}>Cerrar</button></div>
        </>
      )}
    </div>, document.body);
}
