import type { OverviewResponse } from '@contracts/admin';
import { Link } from 'react-router-dom';
import { HEALTH_LABEL, HEALTH_TONE, HealthPanel } from '../components/Health';
import { Badge, Card, Loading, Meter, Na, PageHeader, Stat, loadTone } from '../components/ui';
import { Sparkline } from '../charts/charts';
import { useLive } from '../hooks/useLive';
import { usePoll } from '../hooks/usePoll';
import { bitsPerSec, bytes, dateTime, duration, num, pct } from '../services/format';

const REASON = {
  cpu: 'Aún no hay dos muestras para calcular el porcentaje (se calcula con deltas reales de os.cpus()).',
  net: 'No se pudieron leer los contadores de la interfaz de red de la LAN en este equipo.',
  avail: 'No se pudo leer la memoria disponible del sistema; se muestra memoria libre.',
};

export default function Dashboard() {
  const live = useLive();
  const { data: ov, error } = usePoll<OverviewResponse>('/overview', 15_000);
  const m = live.bundle?.metrics ?? ov?.metrics ?? null;
  const sess = live.bundle?.sessions.summary ?? ov?.sessions;
  const streaming = live.bundle?.streaming ?? ov?.streaming;
  const jobs = live.bundle?.jobs ?? ov?.jobs;
  const hist = live.history;
  if (!ov && !m) return <Loading error={error} />;
  const st = ov?.storage;
  const vol = st?.mediaVolume;
  return (
    <>
      <PageHeader
        title="Panel"
        subtitle="Estado en vivo de tu servidor. Las métricas del sistema operativo y las del proceso NovaPlay se muestran por separado."
        actions={ov && <Badge tone={HEALTH_TONE[ov.health]}>Salud: {HEALTH_LABEL[ov.health]}</Badge>}
      />

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Servidor" value={<span className="text-[#34d399]">En línea</span>} sub={ov ? `v${ov.server.version}` : undefined} />
            <Stat label="Tiempo activo" value={ov ? duration(ov.server.uptimeSeconds) : 'N/D'} sub={ov ? `desde ${dateTime(ov.server.startedAt)}` : undefined} />
          </div>
        </Card>

        <Card>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="CPU total" scope="SO" value={m?.cpu.totalPct != null ? pct(m.cpu.totalPct, 0) : <Na reason={REASON.cpu} />} tone={loadTone(m?.cpu.totalPct ?? null)} sub={m ? `${m.cpu.perCore?.length ?? '—'} núcleos` : undefined} />
            <Stat label="CPU NovaPlay" scope="NovaPlay" value={m?.cpu.processPct != null ? pct(m.cpu.processPct, 1) : <Na reason={REASON.cpu} />} sub={m?.cpu.processCoreMultiple != null ? `${m.cpu.processCoreMultiple.toFixed(0)} % de un núcleo` : undefined} />
          </div>
          <div className="mt-2"><Sparkline values={hist.map((h) => h.cpu.totalPct)} max={100} /></div>
        </Card>

        <Card>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Memoria usada" scope="SO" value={m ? pct(m.memory.usedPct, 0) : 'N/D'} tone={m ? loadTone(m.memory.usedPct, 80, 92) : undefined} sub={m ? `${bytes(m.memory.usedBytes)} de ${bytes(m.memory.totalBytes)}` : undefined} />
            <Stat label="Memoria Node" scope="NovaPlay" value={m ? bytes(m.memory.rss) : 'N/D'} sub={m ? `heap ${bytes(m.memory.heapUsed)} / ${bytes(m.memory.heapTotal)}` : undefined} />
          </div>
          <div className="mt-3"><Meter value={m?.memory.usedPct ?? null} tone={m ? (m.memory.usedPct >= 92 ? 'red' : m.memory.usedPct >= 80 ? 'yellow' : 'purple') : 'gray'} label="Memoria usada" /></div>
          {m && m.memory.availableBytes === null && <p className="mt-1 text-[0.6875rem] text-[#7d8aa3]">{REASON.avail}</p>}
        </Card>

        <Card>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Disco libre" scope="SO" value={vol ? bytes(vol.freeBytes) : <Na reason="No se pudo consultar el volumen de la biblioteca." />} sub={vol ? `de ${bytes(vol.totalBytes)}` : undefined} />
            <Stat label="Biblioteca" value={st ? bytes(st.libraryBytes) : 'N/D'} sub={st ? `${num(ov?.library.series)} series · ${num(ov?.library.movies)} películas${st.moviesBytes ? ` · cine ${bytes(st.moviesBytes)}` : ''}` : undefined} />
          </div>
          <div className="mt-3"><Meter value={vol ? (vol.usedBytes / vol.totalBytes) * 100 : null} tone={vol ? loadTone((vol.usedBytes / vol.totalBytes) * 100, 85, 95) : 'gray'} label="Disco usado" /></div>
        </Card>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Card title="Red" subtitle="Interfaz de la LAN vs. tráfico de /api/stream">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Entrada" scope="SO" value={m?.network.inBps != null ? bitsPerSec(m.network.inBps) : <Na reason={REASON.net} />} />
            <Stat label="Salida" scope="SO" value={m?.network.outBps != null ? bitsPerSec(m.network.outBps) : <Na reason={REASON.net} />} />
            <Stat label="Streaming" scope="NovaPlay" value={m ? bitsPerSec(m.network.homeflixOutBps) : 'N/D'} sub="bytes servidos por /api/stream" />
            <Stat label="Dispositivos" value={num(sess?.devices)} sub={`${num(sess?.sessions)} pestañas`} />
          </div>
          <div className="mt-2"><Sparkline values={hist.map((h) => h.network.outBps)} tone="blue" /></div>
        </Card>

        <Card title="Reproducción" actions={<Link className="text-[0.75rem] text-[#8db8ff] hover:underline" to="/admin/sessions">Ver sesiones</Link>}>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Reproduciendo" value={num(sess?.playing)} tone={sess?.playing ? 'green' : undefined} />
            <Stat label="En pausa" value={num(sess?.paused)} />
            <Stat label="Navegando" value={num(sess?.browsing)} />
          </div>
          <p className="mt-3 text-[0.75rem] text-[#7d8aa3]">{sess?.buffering ? `${sess.buffering} con buffering · ` : ''}máx. simultáneas observadas: {num(sess?.peakConcurrentPlaybacks)}</p>
        </Card>

        <Card title="Biblioteca" actions={<Link className="text-[0.75rem] text-[#8db8ff] hover:underline" to="/admin/library">Gestionar</Link>}>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Series" value={num(ov?.library.series)} />
            <Stat label="Episodios" value={num(ov?.library.episodes)} />
            <Stat label="Películas" value={num(ov?.library.movies)} />
            <Stat label="Miniaturas" value={ov ? `${num(ov.library.thumbnails)}` : 'N/D'} sub={ov ? `de ${num(ov.library.episodesTotal)}` : undefined} />
          </div>
          <p className="mt-3 text-[0.75rem] text-[#7d8aa3]">Último escaneo: {dateTime(ov?.library.lastScanAt)}</p>
        </Card>

        <Card title="Trabajos y errores" actions={<Link className="text-[0.75rem] text-[#8db8ff] hover:underline" to="/admin/jobs">Ver trabajos</Link>}>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Pendientes" value={num(jobs ? jobs.pending : null)} />
            <Stat label="Fallidos" value={num(jobs?.failed)} tone={jobs?.failed ? 'red' : undefined} />
            <Stat label="Errores 24 h" value={num(ov?.recentErrors)} tone={ov?.recentErrors ? 'yellow' : undefined} />
          </div>
          <p className="mt-3 text-[0.75rem] text-[#7d8aa3]"><Link className="text-[#8db8ff] hover:underline" to="/admin/logs">Abrir registros</Link></p>
        </Card>
      </div>

      {streaming && (
        <Card className="mt-3" title="Streaming HTTP (desde el arranque)" subtitle="Peticiones a /api/stream: respuestas 200/206/416, transferencias activas y latencia del servidor">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
            <Stat label="Peticiones" value={num(streaming.requests)} />
            <Stat label="206 parcial" value={num(streaming.status206)} />
            <Stat label="200 / 416" value={`${num(streaming.status200)} / ${num(streaming.status416)}`} />
            <Stat label="Abortadas" value={num(streaming.aborted)} sub="cierres del cliente (saltos)" />
            <Stat label="Activas" value={num(streaming.active)} />
            <Stat label="Bytes servidos" value={bytes(streaming.bytesSent)} />
            <Stat label="1.er byte" value={streaming.ttfbAvgMs != null ? `${streaming.ttfbAvgMs.toFixed(1)} ms` : <Na reason="Aún no se ha servido ninguna petición." />} sub={streaming.ttfbP95Ms != null ? `p95 ${streaming.ttfbP95Ms.toFixed(1)} ms` : undefined} />
            <Stat label="Latencia cab." value={streaming.latencyAvgMs != null ? `${streaming.latencyAvgMs.toFixed(1)} ms` : 'N/D'} />
          </div>
        </Card>
      )}

      <div className="mt-3"><HealthPanel /></div>
    </>
  );
}
