import type { HistoryResponse, StreamDto, StreamIncidentDto, StreamingHealth } from '@contracts/admin';
import { useMemo, useState } from 'react';
import { Legend, LineChart, type Series } from '../charts/charts';
import { Badge, Button, Card, Empty, Loading, Meter, Na, PageHeader, Segmented, Stat, Td, Th, loadTone, type Tone } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { ago, bitsPerSec, bytes, clock, epCode, num, pct } from '../services/format';
import { DeviceIcon } from './Sessions';

const MODE_LABEL: Record<string, { label: string; tone: Tone; hint: string }> = {
  direct: { label: 'Direct Play', tone: 'green', hint: 'Se sirve el archivo original, sin recodificar.' },
  remux: { label: 'Remux', tone: 'blue', hint: 'Cambia el contenedor (p. ej. MKV → MP4) sin recodificar; casi sin CPU.' },
  'audio-transcode': { label: 'Audio', tone: 'yellow', hint: 'El vídeo se copia; solo se convierte el audio.' },
  'video-transcode': { label: 'Transcoding', tone: 'purple', hint: 'El vídeo se recodifica a H.264 (usa CPU/GPU).' },
};
const KIND_LABEL: Record<StreamIncidentDto['kind'], { label: string; tone: Tone }> = {
  'server-error': { label: 'Error del servidor', tone: 'red' },
  'player-error': { label: 'Error del reproductor', tone: 'red' },
  'prepare-failed': { label: 'Preparación fallida', tone: 'red' },
  unavailable: { label: 'No disponible', tone: 'yellow' },
  reconnect: { label: 'Reconexión', tone: 'blue' },
};

const ms = (v: number | null | undefined) => (v === null || v === undefined ? null : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const NoData = ({ why }: { why: string }) => <Na reason={why} />;

function ModeBadge({ mode }: { mode: string | null }) {
  const m = mode ? MODE_LABEL[mode] : undefined;
  return m ? <Badge tone={m.tone} title={m.hint}>{m.label}</Badge> : <Badge title="Aún no se conoce el modo de esta reproducción">Sin determinar</Badge>;
}

function StreamsTable({ streams }: { streams: StreamDto[] }) {
  if (!streams.length) return <Empty>No hay reproducciones activas ahora mismo.</Empty>;
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full min-w-[980px]">
        <thead><tr><Th>Dispositivo</Th><Th>Contenido</Th><Th>Modo</Th><Th>Resolución</Th><Th>Códecs</Th><Th>Ancho de banda</Th><Th>Bytes</Th><Th>Inicio</Th><Th>Buffering</Th><Th>Reconex.</Th></tr></thead>
        <tbody className="divide-y divide-[#1b2436]">
          {streams.map((s) => (
            <tr key={s.playbackId} className="hover:bg-white/[0.02]">
              <Td>
                <div className="flex items-center gap-2"><DeviceIcon kind={s.deviceType} /><span className="font-medium text-[#dbe3f1]">{s.deviceName}</span></div>
                <div className="mt-0.5 text-[0.6875rem] text-[#5d6b85]">{s.ip}{s.profile ? ` · ${s.profile.name}` : ''}</div>
              </Td>
              <Td>
                <div className="max-w-[16rem] truncate text-[#dbe3f1]">{s.seriesName}</div>
                <div className="text-[0.6875rem] text-[#7d8aa3]">{s.kind === 'movie' ? 'Película' : epCode(s.season, s.number)} · {clock(s.positionSeconds)} / {clock(s.durationSeconds)}</div>
              </Td>
              <Td><ModeBadge mode={s.mode} /></Td>
              <Td className="tabular-nums">{s.height ? `${s.width}×${s.height}` : <NoData why="FFprobe aún no analizó este archivo" />}</Td>
              <Td>{[s.videoCodec, s.audioCodec].filter(Boolean).join(' + ').toUpperCase() || <NoData why="FFprobe aún no analizó este archivo" />}</Td>
              <Td className="tabular-nums" title="Velocidad HTTP observada en la última ventana (~5 s); no es el bitrate del vídeo">{s.observedBps != null ? bitsPerSec(s.observedBps) : <NoData why="Aún no hay una ventana de medición" />}</Td>
              <Td className="tabular-nums">{bytes(s.bytes)}</Td>
              <Td className="tabular-nums" title="Desde que el reproductor pide el contenido hasta el primer fotograma (medido en el cliente)">{ms(s.startupMs) ?? <NoData why="El reproductor aún no reportó el inicio" />}</Td>
              <Td className="tabular-nums">{s.bufferEvents}</Td>
              <Td className="tabular-nums">{s.reconnects}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Incidents({ list, counts }: { list: StreamIncidentDto[]; counts: Record<string, number> }) {
  const [filter, setFilter] = useState<'all' | 'real' | 'reconnect'>('all');
  const rows = list.filter((i) => (filter === 'all' ? true : filter === 'reconnect' ? i.kind === 'reconnect' : i.kind !== 'reconnect'));
  return (
    <Card
      title="Historial de incidencias"
      subtitle="Últimas 24 h. Las cancelaciones normales (saltos, cerrar el reproductor) no son incidencias y no se listan: solo se cuentan."
      actions={<Segmented label="Filtro" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Todas' }, { value: 'real', label: 'Errores' }, { value: 'reconnect', label: 'Reconexiones' }]} />}
    >
      <div className="mb-3 flex flex-wrap gap-2">
        {(Object.keys(KIND_LABEL) as StreamIncidentDto['kind'][]).map((k) => <Badge key={k} tone={counts[k] ? KIND_LABEL[k].tone : 'gray'}>{KIND_LABEL[k].label}: {counts[k] ?? 0}</Badge>)}
      </div>
      {rows.length === 0 ? <Empty>Sin incidencias en las últimas 24 horas.</Empty> : (
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead><tr><Th>Hora</Th><Th>Tipo</Th><Th>Código</Th><Th>Dispositivo</Th><Th>Contenido / ruta</Th><Th>Detalle</Th><Th>Veces</Th></tr></thead>
            <tbody className="divide-y divide-[#1b2436]">
              {rows.map((i) => (
                <tr key={i.id} className="align-top hover:bg-white/[0.02]">
                  <Td className="whitespace-nowrap tabular-nums text-[#9aa7bd]" title={new Date(i.ts).toLocaleString('es')}>{ago(i.ts)}</Td>
                  <Td><Badge tone={KIND_LABEL[i.kind].tone}>{KIND_LABEL[i.kind].label}</Badge></Td>
                  <Td className="font-mono text-[0.75rem]">{i.code ?? '—'}</Td>
                  <Td>{i.deviceName ?? '—'}</Td>
                  <Td className="max-w-[14rem] truncate" title={i.episodeLabel ?? i.route ?? ''}>{i.episodeLabel ?? i.route ?? '—'}</Td>
                  <Td className="max-w-[22rem] break-words text-[#9aa7bd]">{i.message || '—'}</Td>
                  <Td className="tabular-nums">{i.repeats > 1 ? `×${i.repeats}` : '1'}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function History() {
  const { data } = usePoll<HistoryResponse>('/metrics/history?range=1h', 15_000);
  const s = useMemo(() => {
    const mk = (name: string, tone: Series['tone'], pick: (p: HistoryResponse['points'][number]) => number | null, area = false): Series => ({ name, tone, area, points: (data?.points ?? []).map((p) => ({ t: p.t, v: pick(p) })) });
    return data && {
      bw: [mk('Streaming NovaPlay', 'green', (p) => p.hfOut, true)],
      cpu: [mk('CPU total (SO)', 'blue', (p) => p.cpu, true), mk('Proceso NovaPlay', 'purple', (p) => p.procCpu)],
      streams: [mk('Reproducciones simultáneas', 'green', (p) => p.streams)],
    };
  }, [data]);
  if (!data || !s) return <Loading />;
  const common = { from: data.from, to: data.to, bucketSeconds: data.bucketSeconds };
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Card title="Ancho de banda servido (1 h)"><Legend series={s.bw} /><LineChart {...common} series={s.bw} format={(v) => `${((v * 8) / 1e6).toFixed(v * 8 >= 1e7 ? 0 : 1)}`} unit=" Mbps" height={150} /></Card>
      <Card title="CPU (1 h)"><Legend series={s.cpu} /><LineChart {...common} series={s.cpu} format={(v) => v.toFixed(0)} unit="%" yMax={100} height={150} /></Card>
      <Card title="Reproducciones simultáneas (1 h)"><Legend series={s.streams} /><LineChart {...common} series={s.streams} format={(v) => v.toFixed(0)} height={150} /></Card>
    </div>
  );
}

export default function StreamingPage() {
  const { data: h, error, reload, updatedAt } = usePoll<StreamingHealth>('/streaming/health', 4000);
  if (!h) return <Loading error={error} />;
  const { live, server, transfers, last24h } = h;
  const modeTotal = Object.values(h.modes).reduce((a, b) => a + b, 0);
  const modeRows = [
    { key: 'direct', n: h.modes.direct }, { key: 'remux', n: h.modes.remux }, { key: 'audio-transcode', n: h.modes.audioTranscode }, { key: 'video-transcode', n: h.modes.videoTranscode },
  ];
  const mode24 = Object.entries(last24h.byMode);
  return (
    <>
      <PageHeader
        title="Streaming Health"
        subtitle="Salud real del streaming: sesiones, ancho de banda, modos de reproducción, recursos del servidor e incidencias. Todo se mide; lo que no se puede medir aparece como N/D."
        actions={<><span className="text-[0.75rem] text-[#7d8aa3]">{updatedAt ? `Actualizado ${ago(updatedAt)}` : ''}</span><Button onClick={reload}>Actualizar</Button></>}
      />

      <Card className="mb-3">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 xl:grid-cols-8">
          <Stat label="Simultáneas" value={num(live.concurrentPlaybacks)} tone={live.concurrentPlaybacks ? 'green' : undefined} sub={`pico ${num(live.peakConcurrentPlaybacks)} desde el arranque`} />
          <Stat label="Dispositivos" value={num(live.devices)} sub={`${num(live.sessions)} sesiones`} />
          <Stat label="Ancho de banda" value={bitsPerSec(live.totalBps)} sub="suma de sesiones activas" />
          <Stat label="Bytes servidos" value={bytes(live.bytesSinceBoot)} sub="desde el arranque" />
          <Stat label="CPU sistema" value={server.cpuTotalPct === null ? <NoData why="El sistema no entregó la lectura de CPU" /> : pct(server.cpuTotalPct, 0)} tone={loadTone(server.cpuTotalPct)} scope="SO" />
          <Stat label="CPU NovaPlay" value={server.cpuProcessPct === null ? <NoData why="Aún no hay dos muestras para calcular el uso del proceso" /> : pct(server.cpuProcessPct, 1)} scope="NovaPlay" />
          <Stat label="Memoria NovaPlay" value={bytes(server.rssBytes, 0)} sub={`SO ${pct(server.memoryUsedPct, 0)} usada`} scope="NovaPlay" />
          <Stat label="Bucle de eventos p99" value={`${server.eventLoopP99Ms.toFixed(1)} ms`} tone={server.eventLoopP99Ms > 100 ? 'yellow' : undefined} />
        </div>
        <div className="mt-3"><Meter value={server.cpuTotalPct} tone={loadTone(server.cpuTotalPct)} label="CPU del sistema" /></div>
      </Card>

      <div className="mb-3 grid gap-3 lg:grid-cols-3">
        <Card title="Modo de reproducción (activas)" subtitle="Direct Play / Remux / Transcoding">
          <div className="space-y-2">
            {modeRows.map((m) => (
              <div key={m.key} className="flex items-center gap-3">
                <span className="w-28"><ModeBadge mode={m.key} /></span>
                <div className="flex-1"><Meter value={m.n} max={Math.max(1, modeTotal)} tone={MODE_LABEL[m.key]!.tone} label={MODE_LABEL[m.key]!.label} /></div>
                <span className="w-6 text-right tabular-nums">{m.n}</span>
              </div>
            ))}
            {h.modes.unknown > 0 && <p className="text-[0.75rem] text-[#7d8aa3]">{h.modes.unknown} sin determinar todavía.</p>}
          </div>
          <p className="mt-3 text-[0.75rem] text-[#7d8aa3]">Últimas 24 h: {mode24.length ? mode24.map(([k, n]) => `${MODE_LABEL[k]?.label ?? 'Sin determinar'} ${n}`).join(' · ') : 'sin reproducciones'}.</p>
        </Card>

        <Card title="Calidad de la experiencia (24 h)" subtitle={`${num(last24h.playbacks)} reproducciones`}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Inicio medio" value={ms(last24h.startupAvgMs) ?? <NoData why="Ningún reproductor reportó el tiempo de inicio en este periodo" />} sub={last24h.startupSamples ? `p95 ${ms(last24h.startupP95Ms)} · ${last24h.startupSamples} medidas` : undefined} />
            <Stat label="Buffering" value={num(last24h.bufferEvents)} sub="eventos" />
            <Stat label="Reconexiones" value={num(last24h.reconnects)} tone={last24h.reconnects ? 'yellow' : undefined} />
            <Stat label="Errores del reproductor" value={num(last24h.playerErrors)} tone={last24h.playerErrors ? 'red' : undefined} />
          </dl>
        </Card>

        <Card title="Peticiones de vídeo (desde el arranque)" subtitle="Cancelaciones normales vs errores reales">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Cancelaciones normales" value={num(transfers.cancelled)} sub="saltos, cierre del reproductor, cortes de red" />
            <Stat label="Errores reales" value={num(transfers.errors)} tone={transfers.errors ? 'red' : 'green'} sub="lectura de disco u otros fallos" />
            <Stat label="Peticiones" value={num(transfers.requests)} sub={`206: ${num(transfers.status206)} · 200: ${num(transfers.status200)} · 416: ${num(transfers.status416)}`} />
            <Stat label="Latencia al 1.er byte" value={ms(transfers.ttfbAvgMs) ?? <NoData why="Aún no se ha servido ningún vídeo" />} sub={transfers.ttfbP95Ms != null ? `p95 ${ms(transfers.ttfbP95Ms)}` : undefined} />
          </dl>
        </Card>
      </div>

      <Card title="Reproducciones activas" subtitle="Dispositivo, contenido, modo, resolución, códecs y consumo por sesión" className="mb-3"><StreamsTable streams={h.streams} /></Card>

      <div className="mb-3"><History /></div>

      <Card title="Preparación de vídeo (FFmpeg)" subtitle={`${h.jobs.running} en curso · ${h.jobs.queued} en cola · ${h.jobs.cancelledSinceBoot} canceladas por no tener reproductor esperando (desde el arranque)`} className="mb-3">
        {h.jobs.list.length === 0 ? <Empty>No hay trabajos de preparación en este momento.</Empty> : (
          <ul className="divide-y divide-[#1b2436]">
            {h.jobs.list.map((j, i) => (
              <li key={i} className="flex items-center gap-3 py-2">
                <ModeBadge mode={j.mode} /><span className="min-w-0 flex-1 truncate">{j.episodeLabel}</span>
                <Badge tone={j.state === 'running' ? 'green' : 'gray'}>{j.state === 'running' ? 'En curso' : 'En cola'}</Badge>
                <span className="w-24 text-right tabular-nums text-[#9aa7bd]">{j.progress != null ? `${Math.round(j.progress * 100)} %` : 'N/D'}{j.speed ? ` · ${j.speed}×` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Incidents list={h.incidents} counts={h.incidentCounts24h} />
    </>
  );
}
