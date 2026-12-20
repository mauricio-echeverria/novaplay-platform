import type { HistoryRange, HistoryResponse, StorageInfo, SystemInfo } from '@contracts/admin';
import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HealthPanel } from '../components/Health';
import { Badge, Button, Card, Loading, Meter, Na, PageHeader, Segmented, Stat, loadTone } from '../components/ui';
import { HBar, Legend, LineChart, type Series } from '../charts/charts';
import { useLive } from '../hooks/useLive';
import { usePoll } from '../hooks/usePoll';
import { bitsPerSec, bytes, dateTime, duration, pct } from '../services/format';

const RANGES: Array<{ value: HistoryRange; label: string }> = [
  { value: '1h', label: '1 h' }, { value: '6h', label: '6 h' }, { value: '24h', label: '24 h' }, { value: '7d', label: '7 d' }, { value: '30d', label: '30 d' },
];

function History({ range }: { range: HistoryRange }) {
  const { data, error } = usePoll<HistoryResponse>(`/metrics/history?range=${range}`, range === '1h' ? 15_000 : 60_000);
  const mk = (_key: string, name: string, tone: Series['tone'], pick: (p: HistoryResponse['points'][number]) => number | null, area = false): Series => ({
    name, tone, area, points: (data?.points ?? []).map((p) => ({ t: p.t, v: pick(p) })),
  });
  const s = useMemo(
    () =>
      data && {
        cpu: [mk('cpu', 'CPU total (SO)', 'blue', (p) => p.cpu, true), mk('proc', 'Proceso NovaPlay', 'purple', (p) => p.procCpu)],
        mem: [mk('mem', 'Memoria usada (SO)', 'purple', (p) => p.memPct, true)],
        net: [mk('in', 'Entrada interfaz (SO)', 'blue', (p) => p.netIn), mk('out', 'Salida interfaz (SO)', 'yellow', (p) => p.netOut), mk('hf', 'Streaming NovaPlay', 'green', (p) => p.hfOut, true)],
        streams: [mk('st', 'Reproducciones simultáneas', 'green', (p) => p.streams), mk('se', 'Sesiones', 'blue', (p) => p.sessions)],
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data],
  );
  if (!data || !s) return <Loading error={error} />;
  const common = { from: data.from, to: data.to, bucketSeconds: data.bucketSeconds };
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card title="CPU"><Legend series={s.cpu} /><LineChart {...common} series={s.cpu} format={(v) => v.toFixed(0)} unit="%" yMax={100} /></Card>
      <Card title="Memoria"><Legend series={s.mem} /><LineChart {...common} series={s.mem} format={(v) => v.toFixed(0)} unit="%" yMax={100} /></Card>
      <Card title="Red" subtitle="Tráfico total de la interfaz frente al servido por NovaPlay"><Legend series={s.net} /><LineChart {...common} series={s.net} format={(v) => bitsPerSec(v)} /></Card>
      <Card title="Reproducciones y sesiones"><Legend series={s.streams} /><LineChart {...common} series={s.streams} format={(v) => v.toFixed(0)} /></Card>
      <p className="text-[0.6875rem] text-[#5d6b85] lg:col-span-2">
        Origen: {data.source === 'memory' ? 'memoria (última hora, muestras reales)' : data.source === 'minute' ? 'agregados por minuto en SQLite' : 'agregados por hora en SQLite'} · cubos de {data.bucketSeconds >= 60 ? `${data.bucketSeconds / 60} min` : `${data.bucketSeconds} s`}.
        Los huecos son periodos en los que el servidor estaba apagado o sin datos: no se rellenan ni se interpolan.
      </p>
    </div>
  );
}

function Storage({ st }: { st: StorageInfo }) {
  const v = st.mediaVolume;
  const parts = [
    { label: 'Biblioteca (vídeos)', value: st.libraryBytes },
    { label: 'Miniaturas', value: st.thumbnailsBytes },
    { label: 'Carátulas (poster/temporadas)', value: st.postersBytes },
    { label: 'Fondos (backdrop)', value: st.backdropsBytes },
    { label: 'Caché FFprobe', value: st.cacheBytes },
    { label: 'Caché de reproducción (adaptada)', value: st.playbackCacheBytes },
    { label: 'Copias de seguridad', value: st.backupsBytes },
    { label: 'Base de datos SQLite', value: st.databaseBytes },
    { label: 'Registros', value: st.logsBytes },
  ];
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card title="Volumen de la biblioteca" subtitle="Medido con statfs sobre la carpeta de medios">
        {v ? (
          <>
            <div className="grid grid-cols-3 gap-3"><Stat label="Total" value={bytes(v.totalBytes)} /><Stat label="Usado" value={bytes(v.usedBytes)} /><Stat label="Libre" value={bytes(v.freeBytes)} tone={loadTone((v.usedBytes / v.totalBytes) * 100, 85, 95)} /></div>
            <div className="mt-3"><Meter value={(v.usedBytes / v.totalBytes) * 100} tone={loadTone((v.usedBytes / v.totalBytes) * 100, 85, 95)} label="Uso del volumen" /></div>
          </>
        ) : <Na reason="No se pudo consultar el volumen." />}
        <dl className="mt-4 space-y-1.5 text-[0.8125rem]">
          {parts.map((p) => <div key={p.label} className="flex justify-between"><dt className="text-[#9aa7bd]">{p.label}</dt><dd className="tabular-nums text-[#dbe3f1]">{bytes(p.value)}</dd></div>)}
          <div className="flex justify-between border-t border-[#1b2436] pt-1.5"><dt className="text-[#9aa7bd]">Carpeta data/ (total)</dt><dd className="tabular-nums text-[#dbe3f1]">{bytes(st.dataBytes)}</dd></div>
        </dl>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Badge tone={st.emptyFiles ? 'red' : 'green'}>{st.emptyFiles ? `${st.emptyFiles} archivo(s) vacío(s)` : 'Sin archivos vacíos'}</Badge>
          <Badge tone={st.duplicateReclaimableBytes === null ? 'gray' : st.duplicateReclaimableBytes ? 'yellow' : 'green'}>{st.duplicateReclaimableBytes === null ? 'Duplicados: sin analizar' : `Duplicados exactos: ${bytes(st.duplicateReclaimableBytes)} liberables`}</Badge>
        </div>
        <p className="mt-3 text-[0.6875rem] text-[#5d6b85]">Tamaños de data/ en caché (se recalculan como mucho cada 5 min); la biblioteca sale del inventario del escáner, sin recorrer los vídeos.</p>
      </Card>
      <Card title="Distribución por serie" subtitle={`Actualizado ${dateTime(st.updatedAt)}`}>
        <HBar tone="purple" format={bytes} items={st.perSeries.map((s) => ({ label: s.name, value: s.bytes, sub: `${s.episodes} episodios · ${s.episodes ? bytes(s.bytes / s.episodes) : 'N/D'} por episodio` }))} />
      </Card>
      <Card title="Por temporada" subtitle="Series que más ocupan; promedio por episodio" className="lg:col-span-2">
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {st.perSeries.slice(0, 9).map((s) => (
            <details key={s.seriesId} className="rounded border border-[#1b2436] p-2 text-[0.8125rem]">
              <summary className="flex cursor-pointer justify-between gap-2"><span className="truncate">{s.name}</span><span className="tabular-nums text-[#9aa7bd]">{bytes(s.bytes)}</span></summary>
              <ul className="mt-2 space-y-1">{s.seasons.map((x) => <li key={x.season} className="flex justify-between text-[#9aa7bd]"><span>{x.season === 0 ? 'Especiales' : `Temporada ${x.season}`} · {x.episodes} ep.</span><span className="tabular-nums">{bytes(x.bytes)} · {x.episodes ? bytes(x.bytes / x.episodes) : 'N/D'}/ep.</span></li>)}</ul>
            </details>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function SystemPage() {
  const live = useLive();
  const [range, setRange] = useState<HistoryRange>('1h');
  const { data, error, reload } = usePoll<{ info: SystemInfo; storage: StorageInfo }>('/system', 60_000);
  const m = live.bundle?.metrics ?? null;
  if (!data) return <Loading error={error} />;
  const { info, storage } = data;
  const un = info.unavailable;
  return (
    <>
      <PageHeader title="Monitor del sistema" subtitle="Métricas reales del equipo (sin sudo ni valores inventados). Lo que no se puede medir se marca N/D con el motivo." actions={<Button onClick={reload}><RefreshCw className="h-3.5 w-3.5" /> Actualizar</Button>} />

      <div className="grid gap-3 lg:grid-cols-3">
        <Card title="Equipo" actions={<Badge tone="blue">Sistema operativo</Badge>}>
          <dl className="space-y-1.5 text-[0.8125rem]">
            {[
              ['Nombre', info.hostname], ['Sistema', `${info.platform} ${info.osRelease}`], ['Arquitectura', info.arch],
              ['CPU', `${info.cpuModel} (${info.cpuCores} núcleos)`], ['Activo desde el arranque', duration(info.osUptimeSeconds)],
            ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="shrink-0 text-[#7d8aa3]">{k}</dt><dd className="truncate text-right text-[#dbe3f1]">{v}</dd></div>)}
          </dl>
          {info.battery ? <p className="mt-2 text-[0.8125rem]">Batería: {info.battery.percent}% · {info.battery.source}{info.battery.charging ? ' (cargando)' : ''}</p> : null}
        </Card>
        <Card title="Proceso NovaPlay" actions={<Badge tone="purple">NovaPlay</Badge>}>
          <dl className="space-y-1.5 text-[0.8125rem]">
            {[
              ['Versión', `v${info.version}`], ['Node.js', info.nodeVersion], ['PID', String(info.pid)], ['Iniciado', dateTime(info.startedAt)], ['Tiempo activo', duration(info.uptimeSeconds)],
              ['RSS', m ? bytes(m.memory.rss) : 'N/D'], ['Heap usado / total', m ? `${bytes(m.memory.heapUsed)} / ${bytes(m.memory.heapTotal)}` : 'N/D'], ['Bucle de eventos (p99)', m ? `${m.eventLoop.p99Ms} ms` : 'N/D'],
            ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="shrink-0 text-[#7d8aa3]">{k}</dt><dd className="truncate text-right text-[#dbe3f1]">{v}</dd></div>)}
          </dl>
        </Card>
        <Card title="Red local" actions={<Badge tone="blue">Sistema operativo</Badge>}>
          <ul className="space-y-1.5 text-[0.8125rem]">
            {info.interfaces.length === 0 ? <li className="text-[#7d8aa3]">Sin interfaz de LAN detectada.</li> : info.interfaces.map((i) => <li key={i.name} className="flex justify-between gap-3"><span className="text-[#7d8aa3]">{i.name}</span><span className="font-mono text-[#dbe3f1]">{i.address}</span></li>)}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Stat label="Entrada" value={m?.network.inBps != null ? bitsPerSec(m.network.inBps) : <Na reason={un.network ?? 'Aún sin dos muestras.'} />} />
            <Stat label="Salida" value={m?.network.outBps != null ? bitsPerSec(m.network.outBps) : <Na reason={un.network ?? 'Aún sin dos muestras.'} />} />
            <Stat label="Acumulado entrada" value={bytes(m?.network.ifaceInBytes)} sub="desde el arranque del SO" />
            <Stat label="Servido por NovaPlay" value={bytes(m?.network.homeflixBytes)} sub="desde que arrancó NovaPlay" />
          </div>
        </Card>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <Card title="CPU en vivo" actions={<Badge tone="blue">Sistema operativo</Badge>} subtitle="Porcentaje calculado con deltas reales entre muestras">
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Stat label="Total" value={m?.cpu.totalPct != null ? pct(m.cpu.totalPct, 1) : <Na reason="Aún sin dos muestras." />} tone={loadTone(m?.cpu.totalPct ?? null)} />
            <Stat label="Proceso NovaPlay" value={m?.cpu.processPct != null ? pct(m.cpu.processPct, 1) : 'N/D'} sub="de la capacidad total" />
            <Stat label="Load average" value={m ? m.cpu.load.map((l) => l.toFixed(2)).join(' · ') : 'N/D'} sub="1/5/15 min — no es un porcentaje" />
          </div>
          {m?.cpu.perCore ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
              {m.cpu.perCore.map((c, i) => (
                <div key={i} className="flex items-center gap-2 text-[0.6875rem] tabular-nums text-[#9aa7bd]"><span className="w-6">#{i}</span><div className="flex-1"><Meter value={c} tone={loadTone(c)} label={`Núcleo ${i}`} /></div><span className="w-8 text-right">{c.toFixed(0)}%</span></div>
              ))}
            </div>
          ) : <Na reason="Aún sin dos muestras." />}
        </Card>
        <Card title="Memoria" subtitle="Sistema operativo y proceso por separado">
          {m ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Usada (SO)" value={pct(m.memory.usedPct, 0)} sub={bytes(m.memory.usedBytes)} tone={loadTone(m.memory.usedPct, 80, 92)} />
                <Stat label="Disponible (SO)" value={m.memory.availableBytes != null ? bytes(m.memory.availableBytes) : <Na reason={un.availableMemory ?? 'No disponible'} />} />
                <Stat label="Total (SO)" value={bytes(m.memory.totalBytes)} />
              </div>
              <div className="mt-3"><Meter value={m.memory.usedPct} tone="purple" label="Memoria usada" /></div>
              <div className="mt-4 grid grid-cols-3 gap-3">
                <Stat label="RSS Node" scope="NovaPlay" value={bytes(m.memory.rss)} />
                <Stat label="Heap" scope="NovaPlay" value={bytes(m.memory.heapUsed)} sub={`de ${bytes(m.memory.heapTotal)}`} />
                <Stat label="Swap" value={m.memory.swapTotalBytes != null ? bytes(m.memory.swapUsedBytes) : <Na reason={un.swap ?? 'No disponible'} />} sub={m.memory.swapTotalBytes != null ? `de ${bytes(m.memory.swapTotalBytes)}` : undefined} />
              </div>
            </>
          ) : <Loading />}
        </Card>
      </div>

      <div className="mb-2 mt-5 flex items-center justify-between"><h2 className="text-[0.9375rem] font-semibold text-white">Historial</h2><Segmented label="Intervalo" value={range} options={RANGES} onChange={setRange} /></div>
      <History range={range} />

      <h2 className="mb-2 mt-5 text-[0.9375rem] font-semibold text-white">Almacenamiento</h2>
      <Storage st={storage} />

      <h2 className="mb-2 mt-5 text-[0.9375rem] font-semibold text-white">Métricas no disponibles</h2>
      <Card>
        <ul className="space-y-1.5 text-[0.8125rem]">
          {Object.entries(un).map(([k, why]) => <li key={k} className="flex gap-2"><Badge tone="gray">N/D</Badge><span className="text-[#9aa7bd]"><strong className="text-[#dbe3f1]">{{ temperature: 'Temperatura', power: 'Consumo', battery: 'Batería', availableMemory: 'Memoria disponible', swap: 'Swap', network: 'Red' }[k] ?? k}</strong>: {why}</span></li>)}
          {Object.keys(un).length === 0 && <li className="text-[#7d8aa3]">Todo disponible en este equipo.</li>}
        </ul>
      </Card>
      <div className="mt-3"><HealthPanel /></div>
    </>
  );
}
