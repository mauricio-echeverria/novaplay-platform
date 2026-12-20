import { MonitorPlay, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { ConnectDeviceDto } from '@contracts/connect';
import { ConnectError, connectApi } from '../../lib/connectClient';
import { useProfileStore } from '../../state/profile';

type View = { k: 'closed' } | { k: 'list'; devices: ConnectDeviceDto[] | null } | { k: 'confirm'; device: ConnectDeviceDto } | { k: 'msg'; text: string };

/**
 * «Reproducir en otro dispositivo»: control remoto sobre un cliente NovaPlay abierto y vinculado (no es Google Cast).
 * Solo lista dispositivos del perfil activo y conectados; nunca interrumpe una reproducción sin confirmación.
 */
export function CastButton({ episodeId, className = '' }: { episodeId: string; className?: string }) {
  const { phase } = useProfileStore();
  const [v, setV] = useState<View>({ k: 'closed' });
  if (phase !== 'active') return null;

  const openList = async () => {
    setV({ k: 'list', devices: null });
    try { setV({ k: 'list', devices: await connectApi.devices() }); } catch { setV({ k: 'msg', text: 'No se pudieron consultar tus dispositivos.' }); }
  };
  const send = async (d: ConnectDeviceDto, replace: boolean) => {
    try {
      const r = await connectApi.command(d.id, 'open', { episodeId }, replace);
      if (r.status === 'ok') setV({ k: 'msg', text: `Reproduciendo en «${d.name}».` });
      else if (r.status === 'busy') setV({ k: 'confirm', device: { ...d, player: r.player ?? d.player } });
      else setV({ k: 'msg', text: r.message });
    } catch (e) { setV({ k: 'msg', text: e instanceof ConnectError ? e.message : 'Error de red.' }); }
  };
  const close = () => setV({ k: 'closed' });
  const online = v.k === 'list' ? (v.devices ?? []).filter((d) => d.online) : [];

  return (
    <>
      <button type="button" data-focusable onClick={() => void openList()} className={className || 'btn btn-quiet h-10 px-3 text-caption'} aria-label="Reproducir en otro dispositivo" title="Reproducir en otro dispositivo">
        <MonitorPlay className="h-4 w-4" /> <span className="hidden sm:inline">Otro dispositivo</span>
      </button>
      {v.k !== 'closed' && createPortal(
        <div role="dialog" aria-modal="true" aria-label="Reproducir en otro dispositivo" className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-4 sm:items-center" onClick={close}>
          <div className="w-full max-w-[24rem] rounded-card bg-ink-900 p-5 shadow-lift" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center"><h2 className="flex-1 text-lead font-bold">Reproducir en otro dispositivo</h2><button type="button" data-focusable onClick={close} aria-label="Cerrar" className="btn btn-quiet btn-icon"><X /></button></div>
            {v.k === 'list' && (v.devices === null ? <p className="mt-3 text-ink-300">Buscando…</p> : online.length === 0
              ? <p className="mt-3 text-ink-300">No hay dispositivos vinculados conectados. Vincula un televisor desde «Vincular dispositivo» o ábrelo en NovaPlay.</p>
              : <ul className="mt-3 space-y-2">{online.map((d) => <li key={d.id}><button type="button" data-focusable data-autofocus onClick={() => void send(d, false)} className="btn btn-secondary h-12 w-full justify-start px-4">{d.name}{d.preferred ? ' · preferido' : ''}{d.player && d.player.state !== 'idle' ? ' · reproduciendo' : ''}</button></li>)}</ul>)}
            {v.k === 'confirm' && (
              <div className="mt-3"><p className="text-ink-200">«{v.device.name}» está reproduciendo{v.device.player?.title ? ` «${v.device.player.title}»` : ''}. ¿Quieres reemplazarlo? Puede que otra persona lo esté viendo.</p>
                <button type="button" data-focusable data-autofocus onClick={() => void send(v.device, true)} className="btn btn-brand mt-4 h-12 w-full">Reemplazar</button>
                <button type="button" data-focusable onClick={close} className="btn btn-secondary mt-2 h-12 w-full">Cancelar</button></div>
            )}
            {v.k === 'msg' && <p role="status" className="mt-3 text-ink-200">{v.text}</p>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
