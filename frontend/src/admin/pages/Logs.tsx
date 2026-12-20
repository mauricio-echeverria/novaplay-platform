import type { LogEntryDto } from '@contracts/admin';
import { Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Loading, PageHeader, inputCls, type Tone } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { timeOnly } from '../services/format';

const LEVEL: Record<LogEntryDto['level'], Tone> = { debug: 'gray', info: 'blue', warn: 'yellow', error: 'red' };

export default function LogsPage() {
  const [level, setLevel] = useState('');
  const [component, setComponent] = useState('');
  const [q, setQ] = useState('');
  const [auto, setAuto] = useState(true);
  const params = new URLSearchParams({ limit: '400' });
  if (level) params.set('level', level);
  if (component) params.set('component', component);
  if (q.trim()) params.set('q', q.trim());
  const { data, error } = usePoll<{ entries: LogEntryDto[]; components: string[]; level: string; files: { files: number; bytes: number } }>(`/logs?${params}`, auto ? 4000 : 0);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHeader title="Registros" subtitle="Eventos estructurados del servidor (sin secretos ni rutas absolutas). Rotación por tamaño y retención por días." actions={<Button onClick={() => setAuto(!auto)}>{auto ? <><Pause className="h-3.5 w-3.5" /> Pausar</> : <><Play className="h-3.5 w-3.5" /> Reanudar</>}</Button>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Nivel" value={level} onChange={(e) => setLevel(e.target.value)} className={inputCls}><option value="">Todos los niveles</option><option value="debug">DEBUG+</option><option value="info">INFO+</option><option value="warn">WARN+</option><option value="error">ERROR</option></select>
        <select aria-label="Componente" value={component} onChange={(e) => setComponent(e.target.value)} className={inputCls}><option value="">Todos los componentes</option>{data.components.map((c) => <option key={c}>{c}</option>)}</select>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en mensajes…" aria-label="Buscar" className={`${inputCls} w-64`} />
      </div>
      <Card>
        {data.entries.length === 0 ? <Empty>No hay registros con este filtro.</Empty> : (
          <ul className="-mx-4 divide-y divide-[#1b2436] font-mono text-[0.75rem]">
            {data.entries.map((e, i) => (
              <li key={`${e.ts}-${i}`} className="px-4 py-1.5 hover:bg-white/[0.02]">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[#5d6b85]">{timeOnly(e.ts)}</span>
                  <span className="w-12"><Badge tone={LEVEL[e.level]}>{e.level.toUpperCase()}</Badge></span>
                  <span className="text-[#8db8ff]">{e.component}</span>
                  <span className="min-w-0 break-words text-[#dbe3f1]">{e.message}</span>
                </div>
                {e.ctx && <div className="ml-[5.5rem] break-all text-[#7d8aa3]">{Object.entries(e.ctx).map(([k, v]) => `${k}=${String(v)}`).join(' ')}</div>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 font-sans text-[0.6875rem] text-[#5d6b85]">Nivel mínimo activo: {data.level.toUpperCase()} · {data.files.files} archivo(s) en disco ({(data.files.bytes / 1024).toFixed(0)} KB). Mostrando los {data.entries.length} más recientes.</p>
      </Card>
    </>
  );
}
