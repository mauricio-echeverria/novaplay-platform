import type { AdminLibraryResponse, AdminSeriesRow } from '@contracts/admin';
import { AlertTriangle, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { Suspense, lazy, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Empty, Loading, Modal, Notice, PageHeader, Segmented, Stat, inputCls } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { bytes, dateTime, duration, num } from '../services/format';

type Filter = 'all' | 'warnings' | 'missing' | 'generated';
type Sort = 'name' | 'size' | 'episodes' | 'duration';

const ART: Record<AdminSeriesRow['artworkSource'], { label: string; tone: 'green' | 'blue' | 'gray' }> = {
  local: { label: 'Local (tuya)', tone: 'green' }, generated: { label: 'Generada', tone: 'blue' }, tmdb: { label: 'TMDB', tone: 'green' }, none: { label: 'Sin carátula', tone: 'gray' },
};

function Detail({ s, onClose }: { s: AdminSeriesRow; onClose: () => void }) {
  return (
    <Modal title={s.name} onClose={onClose} footer={<Link to={`/admin/artwork/${s.id}`}><Button variant="primary"><ImageIcon className="h-4 w-4" /> Gestionar carátulas</Button></Link>}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        {[['Temporadas', num(s.seasons)], ['Episodios', num(s.episodes)], ['Tamaño', bytes(s.sizeBytes)], ['Duración acumulada', s.probedEpisodes ? duration(s.durationSeconds) : 'N/D'],
          ['Resolución', s.resolutions.join(', ') || 'N/D'], ['Vídeo', s.videoCodecs.join(', ').toUpperCase() || 'N/D'], ['Audio', s.audioCodecs.join(', ').toUpperCase() || 'N/D'],
          ['Miniaturas', `${s.thumbnails} de ${s.episodes}`], ['Análisis FFprobe', `${s.probedEpisodes} de ${s.episodes}`], ['Última carátula', dateTime(s.lastArtworkAt)],
          ['Metadatos (metadata.json)', s.hasMetadata ? 'Sí' : 'Sin descripción']].map(([k, v]) => (
          <div key={k}><dt className="text-[0.625rem] uppercase tracking-wider text-[#7d8aa3]">{k}</dt><dd className="text-[0.8125rem] text-[#dbe3f1]">{v}</dd></div>
        ))}
      </dl>
      {s.missing.length > 0 && (
        <Notice tone="yellow">
          <strong>Huecos en la numeración</strong> (solo se detectan saltos dentro de lo que existe; NovaPlay no asume un total oficial):
          <ul className="mt-1 list-disc pl-4">{s.missing.map((m) => <li key={m.season}>Temporada {m.season}: falta{m.numbers.length > 1 ? 'n' : ''} {m.numbers.join(', ')}</li>)}</ul>
        </Notice>
      )}
      {s.warnings.length > 0 && <Notice tone="yellow"><ul className="list-disc pl-4">{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Notice>}
      {s.warnings.length === 0 && s.missing.length === 0 && <Notice tone="blue">Sin incidencias detectadas.</Notice>}
    </Modal>
  );
}

const Integrity = lazy(() => import('./LibraryIntegrity'));
const Duplicates = lazy(() => import('./LibraryDuplicates'));

export default function LibraryPage() {
  const [tab, setTab] = useState<'catalog' | 'integrity' | 'duplicates'>('catalog');
  return (
    <>
      <div className="mb-3"><Segmented label="Sección" value={tab} onChange={setTab} options={[{ value: 'catalog', label: 'Catálogo' }, { value: 'integrity', label: 'Integridad' }, { value: 'duplicates', label: 'Duplicados' }]} /></div>
      {tab === 'catalog' ? <Catalog /> : <Suspense fallback={<Loading />}>{tab === 'integrity' ? <Integrity /> : <Duplicates />}</Suspense>}
    </>
  );
}

function Catalog() {
  const { data, error, reload } = usePoll<AdminLibraryResponse>('/library', 30_000);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('name');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sel, setSel] = useState<AdminSeriesRow | null>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const r = (data?.series ?? []).filter((s) => (!needle || s.name.toLowerCase().includes(needle)) && (filter === 'all' || (filter === 'warnings' && s.warnings.length > 0) || (filter === 'missing' && s.missing.length > 0) || (filter === 'generated' && s.artworkSource === 'generated')));
    return r.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'size' ? b.sizeBytes - a.sizeBytes : sort === 'episodes' ? b.episodes - a.episodes : b.durationSeconds - a.durationSeconds));
  }, [data, q, filter, sort]);

  const refresh = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await post<{ changes: { seriesAdded: string[]; episodesAdded: number; episodesRemoved: number } }>('/library/refresh');
      setMsg(`Biblioteca actualizada: +${r.changes.episodesAdded} / −${r.changes.episodesRemoved} episodios${r.changes.seriesAdded.length ? `, series nuevas: ${r.changes.seriesAdded.join(', ')}` : ''}.`);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Loading error={error} />;
  const t = data.totals;
  return (
    <>
      <PageHeader title="Biblioteca" subtitle="Solo lectura: NovaPlay nunca borra, renombra ni modifica tus vídeos." actions={<Button variant="primary" onClick={refresh} disabled={busy}><RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Actualizar biblioteca</Button>} />
      {msg && <div className="mb-3"><Notice tone="blue">{msg}</Notice></div>}
      <Card className="mb-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label="Series" value={num(t.series)} sub={`${num(t.episodes)} episodios`} /><Stat label="Películas" value={num(t.movies ?? 0)} /><Stat label="Tamaño total" value={bytes(t.sizeBytes + (t.movieSizeBytes ?? 0))} sub={t.movies ? `series ${bytes(t.sizeBytes)} · cine ${bytes(t.movieSizeBytes ?? 0)}` : undefined} />
          <Stat label="Duración total" value={duration(t.durationSeconds + (t.movieDurationSeconds ?? 0))} sub={t.probed < t.episodes ? `de ${t.probed} analizados` : undefined} /><Stat label="Miniaturas" value={`${t.thumbnails}/${t.episodes}`} /><Stat label="Último escaneo" value={<span className="text-[1rem]">{dateTime(data.lastScanAt)}</span>} />
        </div>
      </Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar serie…" aria-label="Buscar serie" className={`${inputCls} w-52`} />
        <Segmented label="Filtro" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Todas' }, { value: 'warnings', label: 'Con avisos' }, { value: 'missing', label: 'Con huecos' }, { value: 'generated', label: 'Carátula generada' }]} />
        <select aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={inputCls}>
          <option value="name">Nombre</option><option value="size">Tamaño</option><option value="episodes">Episodios</option><option value="duration">Duración</option>
        </select>
      </div>
      {rows.length === 0 ? <Empty>Ninguna serie coincide.</Empty> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((s) => (
            <button key={s.id} type="button" onClick={() => setSel(s)} className="flex gap-3 rounded-lg border border-[#1b2436] bg-[#0e1420] p-3 text-left transition-colors hover:border-[#2c3a57] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5b9bff]">
              {s.posterUrl ? <img src={s.posterUrl} alt="" loading="lazy" className="h-32 w-[5.25rem] shrink-0 rounded object-cover" /> : <div className="h-32 w-[5.25rem] shrink-0 rounded bg-white/5" />}
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-[0.9375rem] font-semibold text-white">{s.name}{s.kind === 'movie' && <span className="ml-2 rounded bg-[#7c3aed]/25 px-1.5 py-0.5 align-middle text-[0.6875rem] font-semibold text-[#c4b5fd]">Película</span>}</h3>
                <p className="mt-0.5 text-[0.75rem] text-[#9aa7bd]">{s.seasons} temp. · {s.episodes} episodios · {bytes(s.sizeBytes)}</p>
                <p className="text-[0.75rem] text-[#7d8aa3]">{s.probedEpisodes ? duration(s.durationSeconds) : 'duración N/D'} · {s.resolutions.join(', ') || 'resolución N/D'}</p>
                <p className="truncate text-[0.75rem] text-[#7d8aa3]">{[...s.videoCodecs, ...s.audioCodecs].join(' / ').toUpperCase() || 'códecs N/D'}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge tone={ART[s.artworkSource].tone}>{ART[s.artworkSource].label}</Badge>
                  <Badge tone={s.thumbnails === s.episodes ? 'green' : 'yellow'}>Miniaturas {s.thumbnails}/{s.episodes}</Badge>
                  {s.missing.length > 0 && <Badge tone="yellow"><AlertTriangle className="h-3 w-3" /> Huecos</Badge>}
                  {s.warnings.length > 0 && <Badge tone="yellow">{s.warnings.length} aviso(s)</Badge>}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
      {data.issues.length > 0 && (
        <Card className="mt-3" title="Avisos del escáner" subtitle={`${data.issues.length} incidencias`}>
          <ul className="space-y-1.5 text-[0.8125rem]">{data.issues.slice(0, 40).map((i, k) => <li key={k} className="flex gap-2"><Badge tone={i.severity === 'warning' ? 'yellow' : 'blue'}>{i.kind}</Badge><span className="text-[#9aa7bd]"><strong className="text-[#dbe3f1]">{i.series}</strong>{i.file ? ` / ${i.file}` : ''}: {i.message}</span></li>)}</ul>
        </Card>
      )}
      {sel && <Detail s={sel} onClose={() => setSel(null)} />}
    </>
  );
}
