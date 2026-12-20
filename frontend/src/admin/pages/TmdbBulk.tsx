import type { TmdbBulkItemDto, TmdbBulkState, TmdbStatus } from '@contracts/admin';
import { ArrowLeft, CloudDownload, Eye } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Empty, Meter, Modal, Notice, PageHeader, Spinner, Td, Th } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { TmdbAttribution } from './TmdbPanel';
import { post } from '../services/api';

const LANGS = [{ v: 'es', l: 'Español' }, { v: 'en', l: 'Inglés' }, { v: 'ja', l: 'Japonés' }];
const STATE: Record<TmdbBulkItemDto['state'], { label: string; tone: 'green' | 'blue' | 'yellow' | 'red' | 'gray' }> = {
  ready: { label: 'Lista', tone: 'blue' }, applied: { label: 'Aplicada', tone: 'green' }, skipped: { label: 'Pendiente de revisar', tone: 'yellow' }, failed: { label: 'Fallo', tone: 'red' }, pending: { label: 'En espera', tone: 'gray' },
};

/** Actualización masiva en dos pasos: 1) previsualizar (no escribe nada)  2) aplicar solo lo seguro y no protegido. */
export default function TmdbBulk() {
  const status = usePoll<TmdbStatus>('/artwork/tmdb/status');
  const [lang, setLang] = useState('es');
  const [filter, setFilter] = useState<'all' | 'ready' | 'review' | 'protected'>('all');
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const st = usePoll<TmdbBulkState>('/artwork/tmdb/bulk', 1500);
  const s = st.data;
  const running = s?.phase === 'previewing' || s?.phase === 'applying';
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      st.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const items = (s?.items ?? []).filter((i) => filter === 'all' || (filter === 'ready' && i.state === 'ready') || (filter === 'review' && (i.state === 'skipped' || i.state === 'failed')) || (filter === 'protected' && Object.keys(i.skipped).length > 0));
  const ready = (s?.items ?? []).filter((i) => i.state === 'ready');
  const changes = ready.reduce((n, i) => n + Object.keys(i.plan).length, 0);

  return (
    <>
      <PageHeader title="Actualización masiva · TMDB" subtitle="Previsualiza primero: no se escribe nada hasta que confirmes. Lo bloqueado o aprobado manualmente no se toca." actions={<Link to="/admin/artwork"><Button><ArrowLeft className="h-3.5 w-3.5" /> Carátulas</Button></Link>} />
      {status.data && !status.data.configured && <Notice tone="yellow">TMDB no está configurado (falta <code>TMDB_READ_ACCESS_TOKEN</code> en el servidor).</Notice>}
      {err && <Notice tone="red">{err}</Notice>}
      <div className="mt-3 space-y-3">
        <Card title="Paso 1 · Previsualizar" subtitle="Busca la coincidencia de cada serie y película y calcula qué imágenes se cambiarían (concurrencia limitada y respetando el límite de TMDB)">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[0.6875rem] text-[#7d8aa3]">Idioma preferido<select className="mt-0.5 block h-8 rounded-md border border-[#27334b] bg-[#0b111c] px-2 text-[0.8125rem] text-[#dbe3f1]" value={lang} onChange={(e) => setLang(e.target.value)} disabled={running}>{LANGS.map((l) => <option key={l.v} value={l.v}>{l.l}</option>)}</select></label>
            <Button variant="primary" disabled={running || !status.data?.configured} onClick={() => void act(() => post('/artwork/tmdb/bulk/preview', { confirm: true, language: lang }))}><Eye className="h-3.5 w-3.5" /> Previsualizar todo el catálogo</Button>
            {s && s.phase !== 'idle' && <Button onClick={() => void act(() => post('/artwork/tmdb/bulk/cancel', { confirm: true }))} disabled={s.phase === 'applying'}>Descartar</Button>}
          </div>
          {s && s.phase !== 'idle' && <div className="mt-3 max-w-md"><Meter value={s.total ? (s.done / s.total) * 100 : 0} tone="purple" label={`${s.done}/${s.total}`} /><p className="mt-1 text-[0.6875rem] text-[#7d8aa3]">{s.phase === 'previewing' ? 'Buscando coincidencias…' : s.phase === 'applying' ? 'Descargando y guardando…' : s.phase === 'done' ? 'Terminado' : 'Previsualización lista'}{running && <> <Spinner /></>}</p></div>}
        </Card>

        {s && (s.phase === 'ready' || s.phase === 'applying' || s.phase === 'done') && (
          <Card title="Paso 2 · Revisar y aplicar" subtitle={`${ready.length} listas · ${changes} imágenes a descargar · ${(s.items.length - ready.length)} requieren revisión o ya están protegidas`}
            actions={<Button variant="primary" disabled={s.phase !== 'ready' || ready.length === 0} onClick={() => setConfirm(true)}><CloudDownload className="h-3.5 w-3.5" /> Aplicar {ready.length} seleccionadas…</Button>}>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {([['all', 'Todas'], ['ready', 'Listas'], ['review', 'A revisar'], ['protected', 'Con protegidas']] as const).map(([k, l]) => <Button key={k} variant={filter === k ? 'primary' : 'default'} onClick={() => setFilter(k)}>{l}</Button>)}
            </div>
            {items.length === 0 ? <Empty>Nada que mostrar con este filtro.</Empty> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.75rem]">
                  <thead><tr><Th>Título</Th><Th>Coincidencia en TMDB</Th><Th>Cambios previstos</Th><Th>Estado</Th></tr></thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.id} className="border-t border-[#1b2436] align-top">
                        <Td><Link to={`/admin/artwork/${i.id}`} className="text-[#dbe3f1] hover:underline">{i.name}</Link></Td>
                        <Td>{i.match ? <>{i.match.title}{i.match.year ? ` (${i.match.year})` : ''} <span className="text-[#5d6b85]">· #{i.match.tmdbId} {i.match.by === 'stored' ? '· guardada' : `· ${i.match.score} pts`}</span></> : i.alternatives.length ? <span className="text-[#fbbf24]">{i.alternatives.slice(0, 3).map((a) => `${a.title}${a.year ? ` (${a.year})` : ''}`).join(' / ')}</span> : '—'}</Td>
                        <Td>
                          <div className="flex flex-wrap gap-1.5">
                            {(['poster', 'backdrop', 'logo'] as const).map((k) => i.plan[k] ? (
                              <span key={k} className="flex items-center gap-1 rounded border border-[#27334b] bg-[#0b111c] p-0.5"><img src={i.plan[k]!.previewUrl} alt="" loading="lazy" className={k === 'poster' ? 'h-14 w-9 rounded-sm object-cover' : k === 'backdrop' ? 'h-9 w-16 rounded-sm object-cover' : 'h-8 w-14 object-contain'} /><span className="text-[0.625rem] text-[#9aa7bd]">{k}<br />{i.plan[k]!.width}×{i.plan[k]!.height}</span></span>
                            ) : i.skipped[k] ? <Badge key={k} tone="yellow" title={i.skipped[k]}>{k}: {i.skipped[k]}</Badge> : null)}
                          </div>
                          {i.note && <div className="mt-1 text-[0.6875rem] text-[#7d8aa3]">{i.note}</div>}
                        </Td>
                        <Td><Badge tone={STATE[i.state].tone}>{STATE[i.state].label}</Badge></Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>
      <TmdbAttribution />
      {confirm && (
        <Modal title="Aplicar actualización masiva" onClose={() => setConfirm(false)} footer={<><Button onClick={() => setConfirm(false)}>Cancelar</Button><Button variant="primary" onClick={() => { setConfirm(false); void act(() => post('/artwork/tmdb/bulk/apply', { confirm: true })); }}>Aplicar {ready.length}</Button></>}>
          <p>Se descargarán <b>{changes}</b> imágenes de <b>{ready.length}</b> títulos y se guardarán en este servidor. Las coincidencias ambiguas, las imágenes bloqueadas y las aprobadas manualmente <b>no se tocan</b>. Cada imagen anterior queda en el historial y se puede restaurar.</p>
        </Modal>
      )}
    </>
  );
}
