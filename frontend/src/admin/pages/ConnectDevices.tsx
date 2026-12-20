import type { AdminConnectSnapshot } from '@contracts/connect';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Notice, Td, Th } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { ago, dateTime } from '../services/format';

/** NovaPlay Connect dentro de Sesiones: dispositivos vinculados, vinculaciones pendientes y sesiones de control remoto. Nunca muestra tokens ni códigos. */
export function ConnectDevices() {
  const { data, reload } = usePoll<AdminConnectSnapshot>('/connect', 5000);
  const [ask, setAsk] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return null;
  const active = data.devices.filter((d) => !d.revokedAt);
  const revoke = async (id: string) => {
    setErr(null);
    try { await post(`/connect/devices/${id}/revoke`, { confirm: true }); setAsk(null); reload(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Card title="Dispositivos vinculados (NovaPlay Connect)" subtitle={`${active.length} vinculados · ${active.filter((d) => d.online).length} conectados · ${data.pending.length} vinculaciones pendientes · ${data.controlSessions} sesiones de control remoto`}>
      <Notice tone="blue">La vinculación exige confirmar en el celular con la sesión del perfil. HTTP local no cifra el tráfico: usa solo en una red doméstica de confianza.</Notice>
      {err && <Notice tone="red">{err}</Notice>}
      {ask && (
        <Notice tone="yellow">¿Revocar «{ask.name}»? Pierde el acceso al instante.
          <span className="ml-3 inline-flex gap-2"><Button variant="danger" onClick={() => void revoke(ask.id)}>Revocar</Button><Button onClick={() => setAsk(null)}>Cancelar</Button></span>
        </Notice>
      )}
      {data.devices.length === 0 ? <Empty>No hay dispositivos vinculados.</Empty> : (
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[720px]">
            <thead><tr><Th>Dispositivo</Th><Th>Perfil autorizado</Th><Th>Estado</Th><Th>Reproduciendo</Th><Th>Última actividad</Th><Th>Vinculado</Th><Th /></tr></thead>
            <tbody className="divide-y divide-[#1b2436]">
              {data.devices.map((d) => (
                <tr key={d.id} className="hover:bg-white/[0.02]">
                  <Td><span className="font-medium text-[#dbe3f1]">{d.name}</span><div className="font-mono text-[0.6875rem] text-[#5d6b85]">{d.id.slice(0, 8)} · {d.kind}</div></Td>
                  <Td>{d.profileName || '—'}</Td>
                  <Td>{d.revokedAt ? <Badge tone="gray">Revocado</Badge> : d.online ? <Badge tone="green">Conectado</Badge> : <Badge tone="yellow">Sin conexión</Badge>}</Td>
                  <Td>{d.playing ?? '—'}</Td>
                  <Td title={dateTime(d.lastSeen)}>{ago(d.lastSeen)}</Td>
                  <Td>{dateTime(d.createdAt)}</Td>
                  <Td>{!d.revokedAt && <Button onClick={() => setAsk({ id: d.id, name: d.name })}>Revocar</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.pending.length > 0 && (
        <p className="mt-3 text-[0.75rem] text-[#9aa7bd]">Pendientes: {data.pending.map((p) => `${p.deviceName} (${p.status === 'authorizing' ? 'autorizando' : 'esperando'}, desde ${p.ip})`).join(' · ')}</p>
      )}
    </Card>
  );
}
