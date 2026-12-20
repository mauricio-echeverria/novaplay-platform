import type { IntegrityLevel, IntegrityReport } from '@contracts/admin';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Empty, Loading, Notice, Segmented, Stat, Td, Th } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { dateTime, num } from '../services/format';

const TONE: Record<IntegrityLevel, 'green' | 'yellow' | 'red' | 'gray'> = { healthy: 'green', warning: 'yellow', critical: 'red', unknown: 'gray' };
const LABEL: Record<IntegrityLevel, string> = { healthy: 'Sano', warning: 'Aviso', critical: 'Crítico', unknown: 'Desconocido' };
const KIND: Record<string, string> = { empty: 'Archivo vacío', missing: 'No existe', unreadable: 'Ilegible', 'probe-error': 'FFprobe', 'no-thumbnail': 'Sin miniatura', numbering: 'Numeración', gap: 'Hueco', 'invalid-metadata': 'Metadatos' };

export default function LibraryIntegrity() {
  const { data, error, reload } = usePoll<IntegrityReport>('/library/integrity');
  const [busy, setBusy] = useState<'quick' | 'deep' | null>(null);
  const [level, setLevel] = useState<'problems' | 'all'>('problems');
  const [err, setErr] = useState<string | null>(null);
  const run = async (deep: boolean) => {
    setBusy(deep ? 'deep' : 'quick'); setErr(null);
    try { await post('/library/integrity/run', { deep }); reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  if (!data) return <Loading error={error} />;
  const t = data.totals;
  const items = data.items.filter((i) => level === 'all' || i.level !== 'healthy').filter((i) => level === 'all' || i.kind !== 'no-thumbnail' || data.items.length < 30);
  return (
    <>
      <Card className="mb-3" title="Integridad multimedia" subtitle={`Auditoría de ${dateTime(data.generatedAt)} · ${data.tookMs} ms${data.deep ? ' · con FFprobe' : ''}`}
        actions={<div className="flex gap-2"><Button disabled={!!busy} onClick={() => void run(false)}>{busy === 'quick' ? 'Auditando…' : 'Auditar'}</Button><Button variant="primary" disabled={!!busy} onClick={() => void run(true)}>{busy === 'deep' ? 'Analizando…' : 'Auditar con FFprobe'}</Button></div>}>
        <div className="mb-3 flex items-center gap-2"><Badge tone={TONE[data.level]}>{LABEL[data.level]}</Badge><span className="text-[0.75rem] text-[#7d8aa3]">«Reproducibles» = existen, se leen, no están vacíos y tienen vídeo analizado. Un archivo de 0 bytes nunca cuenta como reproducible.</span></div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label="Detectados" value={num(t.detected)} /><Stat label="Válidos" value={num(t.valid)} sub={`${num(t.unknown)} sin analizar`} /><Stat label="Reproducibles" value={num(t.playable)} tone="green" />
          <Stat label="Vacíos (0 B)" value={num(t.empty)} tone={t.empty ? 'red' : undefined} /><Stat label="No existen" value={num(t.missing)} tone={t.missing ? 'red' : undefined} /><Stat label="Ilegibles" value={num(t.unreadable)} tone={t.unreadable ? 'red' : undefined} />
          <Stat label="Errores FFprobe" value={num(t.probeErrors)} tone={t.probeErrors ? 'red' : undefined} /><Stat label="Sin miniatura" value={num(t.noThumbnail)} tone={t.noThumbnail ? 'yellow' : undefined} /><Stat label="Numeración duplicada" value={num(t.duplicateNumbering)} tone={t.duplicateNumbering ? 'yellow' : undefined} />
          <Stat label="Episodios faltantes" value={num(t.missingEpisodes)} tone={t.missingEpisodes ? 'yellow' : undefined} /><Stat label="Metadatos inválidos" value={num(t.invalidMetadata)} tone={t.invalidMetadata ? 'yellow' : undefined} />
        </div>
      </Card>
      {err && <div className="mb-3"><Notice tone="red">{err}</Notice></div>}
      <Card title="Qué recuperar" subtitle="Se conservan «visto por primera vez» entre auditorías. NovaPlay no borra nada: ver docs/control-center/RECOVERY-KAIJU.md"
        actions={<Segmented label="Mostrar" value={level} onChange={setLevel} options={[{ value: 'problems', label: 'Problemas' }, { value: 'all', label: 'Todo' }]} />}>
        {items.length === 0 ? <Empty>Sin incidencias.</Empty> : (
          <div className="-mx-4 max-h-[30rem] overflow-auto">
            <table className="w-full"><thead><tr><Th>Nivel</Th><Th>Serie</Th><Th>Ep.</Th><Th>Tipo</Th><Th>Detalle</Th><Th>Desde</Th></tr></thead>
              <tbody className="divide-y divide-[#1b2436]">
                {items.slice(0, 300).map((i, k) => (
                  <tr key={k}><Td><Badge tone={TONE[i.level]}>{LABEL[i.level]}</Badge></Td><Td><Link to={`/admin/metadata/${i.seriesId}`} className="hover:underline">{i.series}</Link></Td><Td className="font-mono text-[0.75rem]">{i.code ?? '—'}</Td><Td>{KIND[i.kind] ?? i.kind}</Td><Td className="text-[#9aa7bd]" title={i.file ?? undefined}>{i.message}</Td><Td className="whitespace-nowrap text-[#7d8aa3]">{dateTime(i.firstSeenAt)}</Td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(data.truncated || items.length > 300) && <p className="mt-2 text-[0.75rem] text-[#7d8aa3]">Mostrando las primeras entradas por gravedad.</p>}
      </Card>
    </>
  );
}
