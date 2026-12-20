import type { AdminLibraryResponse, ArtworkCandidate, ArtworkDetail, ArtworkItemInfo, ArtworkVersion, JobsResponse } from '@contracts/admin';
import { CloudDownload, History, RefreshCw, Search, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import TmdbPanel from './TmdbPanel';
import { Badge, Button, Card, Empty, Loading, Modal, Notice, PageHeader, Spinner } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { ago, bytes, clock, dateTime } from '../services/format';

const ORIGIN: Record<ArtworkItemInfo['origin'], { label: string; tone: 'green' | 'blue' | 'purple' | 'gray' | 'yellow' }> = {
  local: { label: 'Archivo tuyo (media/)', tone: 'green' }, generated: { label: 'Generada por NovaPlay', tone: 'blue' }, admin: { label: 'Elegida por ti', tone: 'purple' }, tmdb: { label: 'TMDB (descargada)', tone: 'purple' },
  svg: { label: 'Carátula tipográfica (SVG)', tone: 'gray' }, none: { label: 'Sin imagen', tone: 'yellow' },
};

function Item({ info, title, onState, onRecompose, busy }: { info: ArtworkItemInfo; title: string; onState?: (s: { approved?: boolean; locked?: boolean }) => void; onRecompose?: () => void; busy?: boolean }) {
  const pv = info.provenance;
  const o = ORIGIN[info.origin];
  const wide = info.kind === 'backdrop';
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-2"><h3 className="text-[0.8125rem] font-semibold text-[#dbe3f1]">{title}</h3><Badge tone={o.tone}>{o.label}</Badge></div>
      {info.url ? <img src={info.url} alt={title} className={`rounded border border-[#1b2436] object-cover ${wide ? 'aspect-video w-full' : 'aspect-[2/3] w-44'}`} /> : <div className={`rounded border border-dashed border-[#27334b] ${wide ? 'aspect-video w-full' : 'aspect-[2/3] w-44'}`} />}
      <dl className="mt-2 space-y-0.5 text-[0.75rem] text-[#9aa7bd]">
        <div>Dimensiones: <span className="text-[#dbe3f1]">{info.width && info.height ? `${info.width}×${info.height}` : 'N/D'}</span> · {bytes(info.bytes)}</div>
        <div>Fecha: <span className="text-[#dbe3f1]">{dateTime(info.generatedAt)}</span></div>
        {pv.provider && <div>Proveedor: <span className="text-[#dbe3f1]">TMDB #{pv.provider.tmdbId}</span> · idioma <span className="text-[#dbe3f1]">{pv.provider.language ?? 'sin texto'}</span> · origen {pv.provider.width}×{pv.provider.height} · descargada {dateTime(pv.provider.downloadedAt)}</div>}
        {info.source && <div>Fotograma: <span className="text-[#dbe3f1]">T{info.source.season} E{info.source.episode} @ {clock(info.source.seconds)}</span></div>}
        <div>{pv.provider ? 'Registro' : 'Generador'}: <span className="text-[#dbe3f1]">{pv.provider ? 'descarga' : pv.generator ?? 'sin registro'}</span>{pv.sha256 && <> · SHA-256 <span className="font-mono text-[#dbe3f1]">{pv.sha256.slice(0, 10)}…</span></>}</div>
        {pv.previous && <div>Versión anterior: <span className="font-mono text-[#dbe3f1]">{pv.previous}</span></div>}
      </dl>
      {(info.editable || info.origin === 'tmdb') && onState && info.origin !== 'none' && info.origin !== 'svg' && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {pv.approved && <Badge tone="green">Aprobada</Badge>}
          {pv.locked && <Badge tone="yellow">Bloqueada</Badge>}
          <Button onClick={() => onState({ approved: !pv.approved })} disabled={busy}>{pv.approved ? 'Quitar aprobación' : 'Aprobar'}</Button>
          <Button onClick={() => onState({ locked: !pv.locked })} disabled={busy}>{pv.locked ? 'Desbloquear' : 'Bloquear regeneración'}</Button>
          {info.kind === 'poster' && onRecompose && <Button onClick={onRecompose} disabled={busy || !pv.hasBase} title={pv.hasBase ? 'Rehace degradados, barra violeta y título con el mismo fotograma' : 'Poster anterior a la separación base/composición: no se puede recomponer sin elegir otro fotograma'}>Recomponer identidad</Button>}
        </div>
      )}
    </div>
  );
}

export default function ArtworkPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const lib = usePoll<AdminLibraryResponse>('/library');
  const series = lib.data?.series ?? [];
  const current = id ?? series[0]?.id ?? null;
  const detail = usePoll<ArtworkDetail>(current ? `/artwork/${current}` : null);
  const jobs = usePoll<JobsResponse>('/jobs', 2500);
  const [modal, setModal] = useState<null | { type: 'regen' } | { type: 'select'; c: ArtworkCandidate } | { type: 'restore'; v: ArtworkVersion } | { type: 'compare'; v: ArtworkVersion }>(null);
  const [opts, setOpts] = useState({ poster: true, backdrop: false, thumbnails: false });
  const [kind, setKind] = useState<'poster' | 'backdrop'>('poster');
  const [msg, setMsg] = useState<{ tone: 'blue' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusX, setFocusX] = useState(50);

  const active = (jobs.data?.jobs ?? []).filter((j) => j.seriesId === current && (j.type === 'artwork-regenerate' || j.type === 'artwork-candidates' || j.type === 'thumbnail' || j.type === 'artwork') && (j.state === 'running' || j.state === 'pending'));
  const wasActive = useWasTrue(active.length > 0);
  useEffect(() => {
    if (wasActive === 'fell') detail.reload();
  }, [wasActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'blue', text: ok });
      jobs.reload();
      detail.reload();
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
      setModal(null);
    }
  };

  const d = detail.data;
  const row = series.find((s) => s.id === current);
  return (
    <>
      <PageHeader title="Carátulas" subtitle="Busca imágenes en TMDB, genera, compara y restaura carátulas. Nunca se sobrescribe nada de media/: todo se guarda en data/." actions={<Link to="/admin/artwork-tmdb"><Button><CloudDownload className="h-3.5 w-3.5" /> Actualización masiva TMDB</Button></Link>} />
      <div className="grid gap-3 lg:grid-cols-[14rem_1fr]">
        <Card className="h-fit" title="Series">
          {!lib.data ? <Loading error={lib.error} /> : (
            <ul className="-mx-2 space-y-0.5">
              {series.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => nav(`/admin/artwork/${s.id}`)} aria-current={s.id === current} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[0.8125rem] ${s.id === current ? 'bg-[#1a2a48] text-white' : 'text-[#9aa7bd] hover:bg-white/5'}`}>
                    {s.posterUrl ? <img src={s.posterUrl} alt="" className="h-9 w-6 rounded-sm object-cover" loading="lazy" /> : <span className="h-9 w-6 rounded-sm bg-white/5" />}
                    <span className="truncate">{s.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="min-w-0 space-y-3">
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          {active.length > 0 && (
            <Notice tone="blue">
              <div className="flex items-center gap-2"><Spinner /> {active.map((j) => `${j.label}${j.progress ? ` (${j.progress.done}/${j.progress.total})` : ''} — ${j.state === 'pending' ? 'en espera' : 'en curso'}`).join(' · ')}</div>
            </Notice>
          )}
          {!d ? <Loading error={detail.error} /> : (
            <>
              <Card
                title={d.name}
                subtitle={`Motor de generación ${d.generatorVersion >= 2 ? '2 (selección y recorte inteligentes)' : '1 (original)'}`}
                actions={<Button variant="primary" onClick={() => setModal({ type: 'regen' })} disabled={busy}><Wand2 className="h-3.5 w-3.5" /> Regenerar…</Button>}
              >
                <div className="grid gap-5 md:grid-cols-[auto_1fr]">
                  <Item info={d.poster} title="Poster (2:3)" busy={busy} onState={(st) => void act(() => post(`/artwork/${current}/state`, { confirm: true, kind: 'poster', ...st }), 'Estado del poster actualizado.')} onRecompose={() => void act(() => post(`/artwork/${current}/recompose`, { confirm: true }), 'Poster recompuesto con la identidad NovaPlay.')} />
                  <Item info={d.backdrop} title="Backdrop (16:9)" busy={busy} onState={(st) => void act(() => post(`/artwork/${current}/state`, { confirm: true, kind: 'backdrop', ...st }), 'Estado del backdrop actualizado.')} />
                </div>
                <p className="mt-3 text-[0.6875rem] text-[#5d6b85]">{d.note}</p>
                {row && row.artworkSource === 'local' && <div className="mt-2"><Notice tone="yellow">Esta serie usa un poster de tu carpeta media/: NovaPlay no lo modifica. Una imagen de TMDB que apruebes pasa por delante sin tocar tu archivo, y puedes quitarla cuando quieras.</Notice></div>}
              </Card>

              {current && <TmdbPanel key={current} id={current} detail={d} onChanged={() => detail.reload()} />}

              <Card
                title="Fotogramas candidatos"
                subtitle={d.candidatesAt ? `Calculados ${ago(d.candidatesAt)}: nitidez, contraste, exposición, composición, sin créditos ni duplicados` : 'Aún no se han buscado'}
                actions={<Button onClick={() => void act(() => post(`/artwork/${current}/candidates`), 'Búsqueda de candidatos iniciada.')} disabled={busy || active.length > 0}><Search className="h-3.5 w-3.5" /> Buscar candidatos</Button>}
              >
                {d.candidates.length === 0 ? <Empty>Pulsa «Buscar candidatos» para analizar fotogramas de varios episodios y elegir uno tú.</Empty> : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                    {d.candidates.map((c) => (
                      <button key={c.id} type="button" onClick={() => { setFocusX(50); setModal({ type: 'select', c }); }} className="group text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5b9bff]" aria-label={`Candidato ${c.id}: T${c.season} E${c.episode}`}>
                        <img src={c.url} alt="" loading="lazy" className="aspect-video w-full rounded border border-[#1b2436] object-cover group-hover:border-[#5b9bff]" />
                        <div className="mt-1 flex items-center justify-between text-[0.6875rem] text-[#9aa7bd]"><span>T{c.season} E{c.episode} · {clock(c.seconds)}</span><span className="tabular-nums text-[#dbe3f1]">{Math.round(c.scores.overall * 100)}</span></div>
                        <div className="text-[0.625rem] text-[#5d6b85]">nitidez {Math.round(c.scores.sharpness * 100)} · contraste {Math.round(c.scores.contrast * 100)} · composición {Math.round(c.scores.composition * 100)}</div>
                      </button>
                    ))}
                  </div>
                )}
              </Card>

              <Card title="Historial de versiones" subtitle="Se conservan las últimas 5 de cada tipo">
                {d.history.length === 0 ? <Empty>Todavía no hay versiones anteriores. Aparecen al regenerar, elegir o restaurar.</Empty> : (
                  <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {d.history.map((v) => (
                      <li key={v.file} className="rounded-md border border-[#1b2436] bg-[#0b111c] p-2.5">
                        <img src={v.url} alt="" loading="lazy" className={`rounded object-cover ${v.kind === 'poster' ? 'mx-auto aspect-[2/3] h-40' : 'aspect-video w-full'}`} />
                        <div className="mt-2 flex items-center justify-between text-[0.75rem]"><Badge tone="gray">{v.kind === 'poster' ? 'Poster' : 'Backdrop'}</Badge><span className="text-[#7d8aa3]">{ago(v.at)}</span></div>
                        <div className="mt-2 flex gap-2"><Button onClick={() => setModal({ type: 'compare', v })} className="flex-1"><History className="h-3.5 w-3.5" /> Comparar</Button><Button onClick={() => setModal({ type: 'restore', v })} className="flex-1" disabled={busy}><RefreshCw className="h-3.5 w-3.5" /> Restaurar</Button></div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          )}
        </div>
      </div>

      {modal?.type === 'regen' && d && (
        <Modal title={`Regenerar carátulas de ${d.name}`} onClose={() => setModal(null)} footer={<><Button onClick={() => setModal(null)}>Cancelar</Button><Button variant="danger" disabled={busy || !(opts.poster || opts.backdrop || opts.thumbnails)} onClick={() => void act(() => post(`/artwork/${current}/regenerate`, { confirm: true, ...opts }), 'Regeneración en cola. El resultado aparecerá al terminar.')}>Regenerar</Button></>}>
          <p>Se generarán nuevas imágenes a partir de fotogramas de tus episodios. La versión actual se guarda en el historial y puedes restaurarla.</p>
          {([['poster', 'Poster (2:3)', d.poster.editable], ['backdrop', 'Backdrop (16:9)', d.backdrop.editable], ['thumbnails', 'Miniaturas de los episodios', true]] as const).map(([k, label, ok]) => (
            <label key={k} className={`flex items-center gap-2 ${ok ? '' : 'opacity-50'}`}><input type="checkbox" disabled={!ok} checked={ok && opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} /> {label}{!ok && ' (es un archivo tuyo: no se toca)'}</label>
          ))}
        </Modal>
      )}
      {modal?.type === 'select' && d && (
        <Modal title="Usar este fotograma" onClose={() => setModal(null)} footer={<><Button onClick={() => setModal(null)}>Cancelar</Button><Button variant="primary" disabled={busy} onClick={() => void act(() => post(`/artwork/${current}/select`, { confirm: true, candidateId: modal.c.id, kind, ...(kind === 'poster' ? { focusX: focusX / 100 } : {}) }), 'Carátula actualizada y fijada: no se regenerará sola.')}>Confirmar</Button></>}>
          <div className="relative">
            <img src={modal.c.url} alt="" className="aspect-video w-full rounded object-cover" />
            {kind === 'poster' && <div className="pointer-events-none absolute inset-y-0 rounded border-2 border-[#5b9bff] bg-[#5b9bff]/10" style={{ width: '37.5%', left: `${Math.min(62.5, Math.max(0, focusX - 18.75))}%` }} aria-hidden />}
          </div>
          {kind === 'poster' && (
            <label className="block text-[0.75rem] text-[#7d8aa3]">Centro del recorte del poster: {focusX} %
              <input type="range" min={0} max={100} value={focusX} onChange={(e) => setFocusX(Number(e.target.value))} className="mt-1 w-full" aria-label="Centro horizontal del recorte del poster" />
            </label>
          )}
          <fieldset className="flex gap-4"><legend className="sr-only">Usar como</legend>
            {(['poster', 'backdrop'] as const).map((k) => <label key={k} className="flex items-center gap-1.5"><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} /> {k === 'poster' ? 'Poster (2:3)' : 'Backdrop (16:9)'}</label>)}
          </fieldset>
          <p className="text-[#7d8aa3]">Un poster 2:3 solo aprovecha el 37,5 % del ancho del fotograma: mueve el encuadre azul hasta el personaje. La versión anterior queda en el historial.</p>
        </Modal>
      )}
      {modal?.type === 'restore' && (
        <Modal title="Restaurar versión" onClose={() => setModal(null)} footer={<><Button onClick={() => setModal(null)}>Cancelar</Button><Button variant="primary" disabled={busy} onClick={() => void act(() => post(`/artwork/${current}/restore`, { confirm: true, file: modal.v.file }), 'Versión restaurada.')}>Restaurar</Button></>}>
          <img src={modal.v.url} alt="" className={`rounded object-cover ${modal.v.kind === 'poster' ? 'mx-auto aspect-[2/3] h-64' : 'aspect-video w-full'}`} />
          <p>La imagen actual pasará al historial.</p>
        </Modal>
      )}
      {modal?.type === 'compare' && d && (
        <Modal title="Comparar antes / después" onClose={() => setModal(null)} footer={<Button onClick={() => setModal(null)}>Cerrar</Button>}>
          <div className="grid grid-cols-2 gap-3">
            <figure><figcaption className="mb-1 text-[0.75rem] text-[#7d8aa3]">Versión del historial · {ago(modal.v.at)}</figcaption><img src={modal.v.url} alt="Antes" className={`w-full rounded object-cover ${modal.v.kind === 'poster' ? 'aspect-[2/3]' : 'aspect-video'}`} /></figure>
            <figure><figcaption className="mb-1 text-[0.75rem] text-[#7d8aa3]">Actual</figcaption>{(modal.v.kind === 'poster' ? d.poster.url : d.backdrop.url) && <img src={(modal.v.kind === 'poster' ? d.poster.url : d.backdrop.url)!} alt="Después" className={`w-full rounded object-cover ${modal.v.kind === 'poster' ? 'aspect-[2/3]' : 'aspect-video'}`} />}</figure>
          </div>
        </Modal>
      )}
    </>
  );
}

/** 'fell' un instante cuando pasa de true a false (para recargar tras terminar un trabajo). */
function useWasTrue(v: boolean): 'idle' | 'fell' | 'on' {
  const [prev, setPrev] = useState(false);
  const [out, setOut] = useState<'idle' | 'fell' | 'on'>('idle');
  useEffect(() => {
    if (prev && !v) setOut('fell');
    else setOut(v ? 'on' : 'idle');
    setPrev(v);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return out;
}
