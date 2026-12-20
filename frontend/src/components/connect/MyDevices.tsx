import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ConnectDeviceDto } from '@contracts/connect';
import { connectApi } from '../../lib/connectClient';
import { timeAgo } from '../../lib/format';

const KIND: Record<string, string> = { tv: 'Televisor', mobile: 'Celular', tablet: 'Tableta', desktop: 'Computadora', unknown: 'Dispositivo' };
const CAP: Record<string, string> = { audio: 'audio', subtitles: 'subtítulos', volume: 'volumen del reproductor', next: 'episodios', previous: 'episodios' };

/** «Mis dispositivos»: gestión de los dispositivos vinculados al perfil activo. */
export function MyDevices() {
  const [list, setList] = useState<ConnectDeviceDto[] | null>(null);
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => connectApi.devices().then(setList).catch(() => setErr('No se pudo consultar la lista.')), []);
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 8000); return () => window.clearInterval(t); }, [load]);
  const run = (p: Promise<ConnectDeviceDto[]>) => p.then((l) => { setList(l); setErr(''); }).catch((e: Error) => setErr(e.message));

  return (
    <div>
      {list === null && !err && <p className="text-ink-300">Cargando…</p>}
      {list?.length === 0 && <p className="text-ink-300">Aún no vinculaste ningún dispositivo. En el televisor elige «Vincular dispositivo».</p>}
      <ul className="space-y-3">
        {list?.map((d) => (
          <li key={d.id} className="rounded-card bg-ink-800 p-4">
            <div className="flex flex-wrap items-center gap-2">
              {edit?.id === d.id ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); void run(connectApi.rename(d.id, edit.name)).then(() => setEdit(null)); }}>
                  <input value={edit.name} maxLength={40} onChange={(e) => setEdit({ id: d.id, name: e.target.value })} aria-label="Nombre del dispositivo" className="h-10 flex-1 rounded bg-ink-900 px-3" />
                  <button type="submit" data-focusable className="btn btn-brand h-10 px-4">Guardar</button>
                </form>
              ) : <p className="flex-1 font-semibold">{d.name}{d.preferred && <span className="ml-2 rounded-pill bg-flix/20 px-2 py-0.5 text-micro">Preferido</span>}</p>}
              <span className={`text-micro font-semibold ${d.online ? 'text-ok' : 'text-ink-400'}`}>{d.online ? '● Conectado' : '○ Sin conexión'}</span>
            </div>
            <p className="mt-1 text-caption text-ink-300">{KIND[d.kind] ?? 'Dispositivo'} · vinculado el {new Date(d.createdAt).toLocaleDateString()} · última actividad {timeAgo(d.lastSeen)}</p>
            <p className="text-caption text-ink-400">{d.player && d.player.state !== 'idle' ? `Reproduciendo: ${d.player.title}` : 'Sin reproducción'}{d.player?.caps.length ? ` · admite: ${[...new Set(d.player.caps.map((c) => CAP[c]))].join(', ')}` : ''}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" data-focusable onClick={() => setEdit({ id: d.id, name: d.name })} className="btn btn-secondary h-10 px-4">Renombrar</button>
              {!d.preferred && <button type="button" data-focusable onClick={() => void run(connectApi.prefer(d.id))} className="btn btn-secondary h-10 px-4">Marcar como preferido</button>}
              <button type="button" data-focusable onClick={() => { if (window.confirm(`¿Desvincular «${d.name}»? Perderá el acceso de inmediato.`)) void run(connectApi.unlink(d.id)); }} className="btn btn-secondary h-10 px-4 text-danger">Desvincular</button>
            </div>
          </li>
        ))}
      </ul>
      {err && <p role="alert" className="mt-3 text-caption text-warn">{err}</p>}
      <p className="mt-4 text-caption text-ink-400">Desde el celular: <Link to="/connect" className="underline">vincular con código</Link> · <Link to="/remote" className="underline">abrir el control remoto</Link>.</p>
    </div>
  );
}
