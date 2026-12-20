import type { AdminProfileRow } from '@contracts/profile';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Notice, Td, Th } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { ago, dateTime } from '../services/format';

/**
 * Perfiles de visualización. Un perfil es una etiqueta elegida en el dispositivo: NO identifica ni autentica a una persona.
 * Sin PIN, cualquiera de la red local puede elegirlo. Nunca se muestra el PIN ni su hash.
 */
export default function Profiles() {
  const { data, error, reload } = usePoll<{ profiles: AdminProfileRow[] }>('/profiles', 10_000);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ id: string; kind: 'archive' | 'reset-pin'; name: string } | null>(null);
  if (!data) return <Loading error={error} />;
  const run = async (path: string, body: unknown = {}) => {
    setErr(null);
    try { await post(path, body); setAsk(null); reload(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Card title="Perfiles" subtitle="Separan favoritos, progreso e historial. Un perfil es declarado por el dispositivo; no equivale a una persona autenticada.">
      <Notice tone="blue">Los perfiles sin PIN pueden ser elegidos por cualquier dispositivo de la red local. No expongas NovaPlay a Internet.</Notice>
      {err && <Notice tone="red">{err}</Notice>}
      {ask && (
        <Notice tone="yellow">
          {ask.kind === 'archive' ? `¿Archivar «${ask.name}»? Se oculta de la selección; historial, favoritos y progreso se conservan.` : `¿Quitar el PIN de «${ask.name}»? Cualquiera podrá elegirlo hasta que se ponga uno nuevo.`}
          <span className="ml-3 inline-flex gap-2">
            <Button variant="danger" onClick={() => void run(`/profiles/${ask.id}/${ask.kind}`, { confirm: true })}>Confirmar</Button>
            <Button onClick={() => setAsk(null)}>Cancelar</Button>
          </span>
        </Notice>
      )}
      {data.profiles.length === 0 ? <Empty>Aún no hay perfiles. Se crean desde NovaPlay (icono de perfil en la barra superior).</Empty> : (
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead><tr><Th>Perfil</Th><Th>PIN</Th><Th>Favoritos</Th><Th>Episodios con progreso</Th><Th>Historial</Th><Th>Dispositivos</Th><Th>Última actividad</Th><Th>Estado</Th><Th /></tr></thead>
            <tbody className="divide-y divide-[#1b2436]">
              {data.profiles.map((p) => (
                <tr key={p.id} className="hover:bg-white/[0.02]">
                  <Td><span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ background: p.color }} /><span className="font-medium text-[#dbe3f1]">{p.name}</span><div className="font-mono text-[0.6875rem] text-[#5d6b85]">{p.id.slice(0, 6)} · creado {dateTime(p.createdAt)}</div></Td>
                  <Td>{p.hasPin ? <Badge tone="green">Con PIN</Badge> : <Badge tone="yellow">Sin PIN</Badge>}</Td>
                  <Td>{p.favorites}</Td><Td>{p.progressEntries}</Td><Td>{p.historyEntries}</Td><Td>{p.devices}</Td>
                  <Td title={dateTime(p.lastActivity)}>{p.lastActivity ? ago(p.lastActivity) : '—'}</Td>
                  <Td>{p.archivedAt ? <Badge tone="gray">Archivado</Badge> : <Badge tone="blue">Activo</Badge>}</Td>
                  <Td>
                    <div className="flex gap-2">
                      {p.archivedAt ? <Button onClick={() => void run(`/profiles/${p.id}/restore`)}>Restaurar</Button> : <Button onClick={() => setAsk({ id: p.id, kind: 'archive', name: p.name })}>Archivar</Button>}
                      {p.hasPin && !p.archivedAt && <Button onClick={() => setAsk({ id: p.id, kind: 'reset-pin', name: p.name })}>Quitar PIN</Button>}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
