import type { DeviceKind, SessionDto, SessionState, StreamDto } from '@contracts/admin';
import { Laptop, Pencil, Smartphone, Tablet, Tv, HelpCircle } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Modal, Notice, PageHeader, Stat, Td, Th, inputCls, type Tone } from '../components/ui';
import { useLive } from '../hooks/useLive';
import { ConnectDevices } from './ConnectDevices';
import { post } from '../services/api';
import { ago, bitsPerSec, bytes, clock, epCode, num, pct, timeOnly } from '../services/format';

const STATE_LABEL: Record<SessionState, string> = { browsing: 'Navegando', playing: 'Reproduciendo', paused: 'En pausa', buffering: 'Buffering', idle: 'Inactivo', disconnected: 'Desconectado' };
const STATE_TONE: Record<SessionState, Tone> = { browsing: 'blue', playing: 'green', paused: 'yellow', buffering: 'purple', idle: 'gray', disconnected: 'gray' };
const KIND: Record<DeviceKind, { icon: typeof Tv; label: string }> = {
  tv: { icon: Tv, label: 'Smart TV' }, mobile: { icon: Smartphone, label: 'Móvil' }, tablet: { icon: Tablet, label: 'Tableta' }, desktop: { icon: Laptop, label: 'Ordenador' }, unknown: { icon: HelpCircle, label: 'Desconocido' },
};
export const DeviceIcon = ({ kind }: { kind: DeviceKind }) => {
  const I = KIND[kind].icon;
  return <I className="h-4 w-4 shrink-0 text-[#8b97ad]" aria-label={KIND[kind].label} />;
};

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div title={hint} className="min-w-0">
      <dt className="text-[0.625rem] uppercase tracking-wider text-[#7d8aa3]">{label}</dt>
      <dd className="truncate text-[0.8125rem] tabular-nums text-[#dbe3f1]">{value}</dd>
    </div>
  );
}

function StreamCard({ s }: { s: StreamDto }) {
  const res = s.height ? `${s.width}×${s.height}` : 'N/D';
  return (
    <article className="flex gap-3 rounded-lg border border-[#1b2436] bg-[#0b111c] p-3">
      {s.posterUrl ? <img src={s.posterUrl} alt="" className="h-28 w-[4.5rem] shrink-0 rounded object-cover" loading="lazy" /> : <div className="h-28 w-[4.5rem] shrink-0 rounded bg-white/5" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="truncate text-[0.9375rem] font-semibold text-white">{s.seriesName}</h3>
          <Badge tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</Badge>
          {s.kind === 'movie' && <Badge tone="purple">Película</Badge>}
          {s.directPlay && <Badge tone="blue" title="Se sirve el archivo original sin transcodificar (NovaPlay no transcodifica)">Direct Play</Badge>}
        </div>
        <p className="mt-0.5 truncate text-[0.8125rem] text-[#9aa7bd]">{s.kind === 'movie' ? 'Película' : <>{epCode(s.season, s.number)}{s.episodeTitle && !/^(episode|episodio)/i.test(s.episodeTitle) ? ` · ${s.episodeTitle}` : ''}</>}</p>
        <p className="mt-1 flex items-center gap-1.5 text-[0.75rem] text-[#7d8aa3]"><DeviceIcon kind={s.deviceType} /> {s.deviceName} · {s.ip}{s.profile ? <> · <span title="Perfil declarado en el dispositivo; no es una persona autenticada">perfil {s.profile.name}</span></> : null}</p>
        <div className="mt-2 flex items-center gap-2 text-[0.75rem] tabular-nums text-[#9aa7bd]">
          <span>{clock(s.positionSeconds)}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded bg-white/[0.07]"><div className="h-full rounded bg-[#34d399]" style={{ width: `${s.percent ?? 0}%` }} /></div>
          <span>{clock(s.durationSeconds)}</span>
          <span className="w-9 text-right">{s.percent != null ? pct(s.percent, 0) : '—'}</span>
        </div>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
          <Fact label="Resolución" value={res} />
          <Fact label="Códec" value={[s.videoCodec, s.audioCodec].filter(Boolean).join(' + ').toUpperCase() || 'N/D'} />
          <Fact label="Bitrate nominal" value={s.nominalBitrate ? bitsPerSec(s.nominalBitrate / 8) : 'N/D'} hint="Bitrate del archivo según FFprobe" />
          <Fact label="Velocidad HTTP" value={s.observedBps != null ? bitsPerSec(s.observedBps) : 'N/D'} hint="Observada en la última ventana de ~5 s; no es el bitrate del vídeo" />
          <Fact label="Bytes servidos" value={bytes(s.bytes)} hint="Transferidos por /api/stream a esta reproducción" />
          <Fact label="Posición" value={clock(s.positionSeconds)} hint="Reportada por el reproductor" />
          <Fact label="Tiempo visto" value={clock(s.watchedSeconds)} hint="Sin pausas ni saltos" />
          <Fact label="Buffering / errores" value={`${s.bufferEvents} / ${s.errors}`} />
        </dl>
        <p className="mt-1.5 text-[0.6875rem] text-[#5d6b85]">Última actividad {ago(s.lastActivity)}</p>
      </div>
    </article>
  );
}

function RenameModal({ s, onClose }: { s: SessionDto; onClose: () => void }) {
  const [name, setName] = useState(s.customName ?? '');
  const [err, setErr] = useState<string | null>(null);
  const save = async (value: string | null) => {
    try {
      await post(`/devices/${s.deviceId}/name`, { name: value });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Modal title="Nombre del dispositivo" onClose={onClose} footer={<><Button onClick={() => void save(null)}>Quitar nombre</Button><Button variant="primary" onClick={() => void save(name)}>Guardar</Button></>}>
      <p>Solo tú asignas nombres. Un dispositivo es un navegador concreto, no una persona.</p>
      <input autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="p. ej. Televisor del salón" className={`${inputCls} w-full`} />
      {err && <Notice tone="red">{err}</Notice>}
    </Modal>
  );
}

export default function SessionsPage() {
  const live = useLive();
  const [rename, setRename] = useState<SessionDto | null>(null);
  const snap = live.bundle?.sessions;
  if (!snap) return <Loading />;
  const sum = snap.summary;
  const rows = snap.sessions.filter((s) => s.state !== 'disconnected');
  const gone = snap.sessions.filter((s) => s.state === 'disconnected');
  return (
    <>
      <PageHeader title="Sesiones y reproducciones" subtitle="Dispositivos, pestañas y reproducciones en vivo. El perfil es el declarado en el dispositivo (sin PIN lo puede elegir cualquiera de la red): un dispositivo o un perfil no son una persona autenticada." />
      <Card className="mb-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
          <Stat label="Dispositivos" value={num(sum.devices)} />
          <Stat label="Sesiones" value={num(sum.sessions)} sub="pestañas abiertas" />
          <Stat label="Reproduciendo" value={num(sum.playing)} tone={sum.playing ? 'green' : undefined} />
          <Stat label="En pausa" value={num(sum.paused)} />
          <Stat label="Navegando" value={num(sum.browsing)} />
          <Stat label="Inactivas" value={num(sum.idle)} />
          <Stat label="Ancho de banda" value={bitsPerSec(sum.attributableBps)} sub="atribuible a streams" />
          <Stat label="Máx. simultáneas" value={num(sum.peakConcurrentPlaybacks)} sub="desde el arranque" />
        </div>
      </Card>

      <Card title="Reproducciones activas" subtitle={`${snap.streams.length} en curso`} className="mb-3">
        {snap.streams.length === 0 ? (
          <Empty>No hay reproducciones activas ahora mismo.</Empty>
        ) : (
          <div className="grid gap-3 xl:grid-cols-2">{snap.streams.map((s) => <StreamCard key={s.playbackId} s={s} />)}</div>
        )}
        <p className="mt-3 text-[0.6875rem] leading-4 text-[#5d6b85]">
          <strong className="text-[#7d8aa3]">Bitrate nominal</strong>: el del archivo (FFprobe). <strong className="text-[#7d8aa3]">Velocidad HTTP</strong>: lo que el servidor entrega en la última ventana (el navegador precarga, por eso difiere).
          <strong className="text-[#7d8aa3]"> Bytes</strong>: acumulado servido. <strong className="text-[#7d8aa3]">Posición</strong>: la reportada por el reproductor. NovaPlay sirve el archivo original; no transcodifica.
        </p>
      </Card>

      <Card title="Sesiones" subtitle="Cada pestaña es una sesión. Desconectada tras ~60 s sin latido (los latidos llegan cada 15 s)">
        {rows.length === 0 ? (
          <Empty>No hay sesiones activas. Abre NovaPlay en otro dispositivo o pestaña para verla aquí.</Empty>
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr><Th>Dispositivo</Th><Th>Perfil</Th><Th>IP</Th><Th>Navegador / SO</Th><Th>Página</Th><Th>Estado</Th><Th>Conectado</Th><Th>Última actividad</Th></tr></thead>
              <tbody className="divide-y divide-[#1b2436]">
                {rows.map((s) => (
                  <tr key={s.id} className="hover:bg-white/[0.02]">
                    <Td>
                      <div className="flex items-center gap-2"><DeviceIcon kind={s.deviceType} /><span className="font-medium text-[#dbe3f1]">{s.deviceName}</span>
                        <button type="button" aria-label={`Renombrar ${s.deviceName}`} onClick={() => setRename(s)} className="rounded p-1 text-[#5d6b85] hover:bg-white/5 hover:text-white"><Pencil className="h-3 w-3" /></button></div>
                      <div className="mt-0.5 font-mono text-[0.6875rem] text-[#5d6b85]">dev {s.deviceId.slice(0, 6)} · ses {s.id.slice(0, 6)}</div>
                    </Td>
                    <Td>{s.profile ? s.profile.name : <span className="text-[#5d6b85]">—</span>}</Td>
                    <Td className="font-mono text-[0.75rem]">{s.ip}</Td>
                    <Td>{s.browser} · {s.os}</Td>
                    <Td className="max-w-[12rem] truncate font-mono text-[0.75rem]" title={s.page}>{s.page}</Td>
                    <Td><Badge tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</Badge></Td>
                    <Td className="tabular-nums text-[#9aa7bd]">{timeOnly(s.connectedAt)}</Td>
                    <Td className="text-[#9aa7bd]">{ago(s.lastSeen)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {gone.length > 0 && <p className="mt-3 text-[0.75rem] text-[#7d8aa3]">{gone.length} sesión(es) desconectada(s) recientemente (se eliminan de la memoria tras 10 min).</p>}
      </Card>
      <ConnectDevices />
      {rename && <RenameModal s={rename} onClose={() => setRename(null)} />}
    </>
  );
}
