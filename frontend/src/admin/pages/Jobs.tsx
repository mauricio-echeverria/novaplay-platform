import type { JobDto, JobState, JobsResponse } from '@contracts/admin';
import { Pause, RotateCcw, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Meter, Notice, PageHeader, Segmented, Stat, Td, Th, type Tone } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { ago, duration, num } from '../services/format';

const STATE: Record<JobState, { label: string; tone: Tone }> = { pending: { label: 'Pendiente', tone: 'yellow' }, running: { label: 'En curso', tone: 'blue' }, completed: { label: 'Completado', tone: 'green' }, failed: { label: 'Fallido', tone: 'red' }, cancelled: { label: 'Cancelado', tone: 'gray' } };
const TYPE: Record<string, string> = { scan: 'Escaneo', probe: 'FFprobe', thumbnail: 'Miniatura', artwork: 'Carátulas', 'artwork-regenerate': 'Regenerar carátulas', 'artwork-candidates': 'Candidatos', cleanup: 'Limpieza de caché' };
const ms = (v: number | null) => (v === null ? '—' : v < 1000 ? `${Math.round(v)} ms` : duration(v / 1000));

export default function JobsPage() {
  const { data, error, reload } = usePoll<JobsResponse>('/jobs', 2500);
  const [state, setState] = useState<'all' | JobState>('all');
  const [type, setType] = useState('all');
  const [msg, setMsg] = useState<{ tone: 'blue' | 'red'; text: string } | null>(null);
  const jobs = useMemo(() => (data?.jobs ?? []).filter((j) => (state === 'all' || j.state === state) && (type === 'all' || j.type === type)), [data, state, type]);
  if (!data) return <Loading error={error} />;
  const s = data.summary;
  const act = async (j: JobDto, what: 'retry' | 'cancel') => {
    try {
      await post(`/jobs/${j.id}/${what}`);
      setMsg({ tone: 'blue', text: what === 'retry' ? 'Trabajo reintentado.' : 'Trabajo cancelado.' });
      reload();
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    }
  };
  return (
    <>
      <PageHeader title="Trabajos multimedia" subtitle="Escaneo, FFprobe, miniaturas y carátulas. Concurrencia limitada; la reproducción tiene prioridad sobre la generación de imágenes." />
      {s.deferredForPlayback && <div className="mb-3"><Notice tone="blue"><Pause className="mr-1 inline h-3.5 w-3.5" /> Hay reproducciones activas: los trabajos de imagen esperan y solo corre 1 trabajo a la vez hasta que termine la reproducción.</Notice></div>}
      {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <Card className="mb-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label="En curso" value={num(s.running)} tone={s.running ? 'blue' : undefined} /><Stat label="Pendientes" value={num(s.pending)} /><Stat label="Completados" value={num(s.completed)} tone="green" />
          <Stat label="Fallidos" value={num(s.failed)} tone={s.failed ? 'red' : undefined} /><Stat label="Cancelados" value={num(s.cancelled)} /><Stat label="Concurrencia" value={num(s.concurrency)} sub="máx. simultáneos" />
        </div>
      </Card>
      <div className="mb-3 flex flex-wrap gap-2">
        <Segmented label="Estado" value={state} onChange={setState} options={[{ value: 'all', label: 'Todos' }, { value: 'running', label: 'En curso' }, { value: 'pending', label: 'Pendientes' }, { value: 'failed', label: 'Fallidos' }, { value: 'completed', label: 'Completados' }]} />
        <select aria-label="Tipo" value={type} onChange={(e) => setType(e.target.value)} className="h-8 rounded-md border border-[#27334b] bg-[#0b111c] px-2 text-[0.8125rem] text-[#dbe3f1]">
          <option value="all">Todos los tipos</option>{Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <Card>
        {jobs.length === 0 ? <Empty>No hay trabajos con este filtro.</Empty> : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead><tr><Th>Estado</Th><Th>Tipo</Th><Th>Serie</Th><Th>Descripción</Th><Th>Espera</Th><Th>Duración</Th><Th>Progreso</Th><Th>Intentos</Th><Th /></tr></thead>
              <tbody className="divide-y divide-[#1b2436]">
                {jobs.map((j) => (
                  <tr key={j.id} className="align-top hover:bg-white/[0.02]">
                    <Td><Badge tone={STATE[j.state].tone}>{STATE[j.state].label}</Badge></Td>
                    <Td>{TYPE[j.type] ?? j.type}</Td>
                    <Td className="max-w-[10rem] truncate">{j.seriesName ?? '—'}</Td>
                    <Td><div>{j.label}</div>{j.error && <div className="mt-0.5 max-w-[22rem] text-[0.75rem] text-[#f87171]">{j.error}</div>}<div className="text-[0.6875rem] text-[#5d6b85]">{j.finishedAt ? `terminó ${ago(j.finishedAt)}` : `creado ${ago(j.createdAt)}`}</div></Td>
                    <Td className="tabular-nums text-[#9aa7bd]">{ms(j.waitMs)}</Td>
                    <Td className="tabular-nums text-[#9aa7bd]">{ms(j.runMs)}</Td>
                    <Td className="w-32">{j.progress ? <><Meter value={j.progress.done} max={Math.max(1, j.progress.total)} tone="blue" label="Progreso" /><div className="mt-0.5 text-[0.6875rem] tabular-nums text-[#7d8aa3]">{j.progress.done}/{j.progress.total}</div></> : <span className="text-[#5d6b85]" title="Este trabajo no tiene un progreso medible">—</span>}</Td>
                    <Td className="tabular-nums">{j.attempts}</Td>
                    <Td className="text-right">
                      {j.retryable && <Button onClick={() => void act(j, 'retry')}><RotateCcw className="h-3.5 w-3.5" /> Reintentar</Button>}
                      {j.cancellable && <Button variant="ghost" onClick={() => void act(j, 'cancel')} aria-label="Cancelar"><X className="h-3.5 w-3.5" /></Button>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[0.6875rem] text-[#5d6b85]">Solo se ejecutan procesos propios de NovaPlay (FFmpeg/FFprobe lanzados por la cola); nunca se detienen procesos ajenos. Los trabajos en ejecución no se pueden interrumpir, solo los pendientes.</p>
      </Card>
    </>
  );
}
