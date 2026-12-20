import type { SegmentDto, SegmentEpisodeDto, SegmentKind, SmartSkipOverview } from '@contracts/segments';
import type { StreamingHealth } from '@contracts/admin';
import { Check, Eraser, Play, RefreshCw, Save, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Notice, PageHeader, Spinner, Stat, Td, Th, inputCls } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { adminFetch, post, put } from '../services/api';
import { formatTime } from '../../lib/format';

const KIND: Record<SegmentKind, string> = { intro: 'Intro', recap: 'Resumen', credits: 'Créditos' };
const STATUS: Record<SegmentDto['status'], { label: string; tone: 'green' | 'yellow' | 'gray' }> = { approved: { label: 'Aprobado', tone: 'green' }, pending: { label: 'Pendiente', tone: 'yellow' }, disabled: { label: 'Desactivado', tone: 'gray' } };
const parseTime = (v: string): number | null => {
  const m = v.trim().match(/^(?:(\d+):)?(\d{1,2})(?::(\d{2}))?$/);
  if (/^\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  if (!m) return null;
  const parts = v.trim().split(':').map(Number);
  return parts.length === 3 ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]! : parts[0]! * 60 + parts[1]!;
};
const act = (path: string, body: object = {}) => post(path, { confirm: true, ...body });

/** Smart Skip: intervalos de intro / resumen / créditos por episodio. Las detecciones automáticas nacen PENDIENTES y no llegan al reproductor hasta aprobarlas. */
export default function SmartSkip() {
  const ov = usePoll<SmartSkipOverview>('/smart-skip', 3000);
  const health = usePoll<StreamingHealth>('/streaming/health', 10000);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); ov.reload(); } catch (e) { setErr((e as Error).message); } };
  if (!ov.data) return <Loading error={ov.error} />;
  const { stats, job, series } = ov.data;
  const h = health.data;
  return (
    <>
      <PageHeader title="Smart Skip" subtitle="Detecta intros y créditos comparando el audio de los episodios de una temporada. Nada llega al reproductor hasta que lo apruebas." actions={
        <><Button disabled={!ov.data.ffmpegAvailable || job.running} onClick={() => void run(() => act('/smart-skip/analyze-all'))}><RefreshCw className="h-3.5 w-3.5" /> Analizar lo pendiente</Button>
          {job.running && <Button onClick={() => void run(() => act('/smart-skip/cancel'))}><X className="h-3.5 w-3.5" /> Detener</Button>}</>} />
      {err && <Notice tone="red">{err}</Notice>}
      {!ov.data.ffmpegAvailable && <Notice tone="yellow">FFmpeg no está disponible: no se puede analizar el audio. Los intervalos manuales siguen funcionando.</Notice>}
      {job.running && <Notice tone="blue"><Spinner /> {job.waitingForPlayback ? 'En pausa: hay una reproducción activa (tiene prioridad). ' : 'Analizando '}{job.label ?? ''} · {job.done}/{job.total}{job.queued ? ` · ${job.queued} en cola` : ''}</Notice>}
      {job.lastError && !job.running && <Notice tone="yellow">Último error: {job.lastError}</Notice>}

      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Intros detectados" value={stats.introsDetected} sub="automáticos" />
        <Stat label="Pendientes de aprobar" value={stats.pendingApproval} tone={stats.pendingApproval ? 'yellow' : undefined} />
        <Stat label="Aprobados" value={stats.approved} tone="green" sub={`${stats.manual} manuales`} />
        <Stat label="Episodios analizados" value={stats.analyzedEpisodes} sub={stats.analysisSecondsAvg !== null ? `${stats.analysisSecondsAvg} s de media` : 'sin datos'} />
        <Stat label="Tiempo de análisis" value={`${stats.analysisSecondsTotal} s`} sub="acumulado" />
        <Stat label="Saltos" value={stats.skipped.intro + stats.skipped.recap + stats.skipped.credits} sub={`intro ${stats.skipped.intro} · resumen ${stats.skipped.recap} · créditos ${stats.skipped.credits}`} />
        <Stat label="Siguiente automático" value={stats.autoNextEpisode} sub={`${stats.nextEpisodeClicks} con «Reproducir ahora»`} />
        <Stat label="Modo Ambiente" value={stats.ambientActivations} sub="activaciones" />
        <Stat label="Reproducciones simultáneas" value={h ? h.live.concurrentPlaybacks : '—'} sub={h ? `pico ${h.live.peakConcurrentPlaybacks}` : undefined} />
        <Stat label="CPU / memoria" value={h ? `${h.server.cpuProcessPct ?? 'N/D'}% · ${h.server.memoryUsedPct}%` : '—'} sub="proceso · sistema" />
        <Stat label="Errores del reproductor" value={h ? h.last24h.playerErrors : '—'} tone={h && h.last24h.playerErrors ? 'red' : undefined} sub="últimas 24 h" />
      </div>

      <Card title="Series" subtitle="Ordenadas por detecciones pendientes de revisar" className="mt-3">
        {series.length === 0 ? <Empty>Sin series.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><Th>Serie</Th><Th>Episodios</Th><Th>Analizados</Th><Th>Detectados</Th><Th>Pendientes</Th><Th>Aprobados</Th><Th /></tr></thead>
            <tbody>{series.slice(0, 200).map((s) => (
              <tr key={s.seriesId} className="border-t border-[#1b2638] hover:bg-[#0f1624]">
                <Td>{s.name}</Td><Td>{s.episodes}</Td><Td>{s.analyzed}</Td><Td>{s.detected}</Td><Td>{s.pending ? <Badge tone="yellow">{s.pending}</Badge> : 0}</Td><Td>{s.approved}</Td>
                <Td><Button onClick={() => setOpen(open === s.seriesId ? null : s.seriesId)}>{open === s.seriesId ? 'Cerrar' : 'Abrir'}</Button></Td>
              </tr>))}</tbody></table></div>
        )}
      </Card>
      {open && <SeriesDetail key={open} seriesId={open} name={series.find((s) => s.seriesId === open)?.name ?? open} ffmpeg={ov.data.ffmpegAvailable} onChanged={ov.reload} />}
    </>
  );
}

function SeriesDetail({ seriesId, name, ffmpeg, onChanged }: { seriesId: string; name: string; ffmpeg: boolean; onChanged: () => void }) {
  const d = usePoll<{ episodes: SegmentEpisodeDto[] }>(`/smart-skip/series/${seriesId}`, 4000);
  const [season, setSeason] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ episodeId: string; kind: SegmentKind; start: string; end: string } | null>(null);
  const [minConf, setMinConf] = useState(0.5);
  const eps = d.data?.episodes ?? [];
  const seasons = useMemo(() => [...new Set(eps.map((e) => e.season))].filter((s) => s > 0).sort((a, b) => a - b), [eps]);
  useEffect(() => { if (season === null && seasons.length) setSeason(seasons[0]!); }, [seasons, season]);
  const shown = eps.filter((e) => e.season === season);
  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); d.reload(); onChanged(); } catch (e) { setErr((e as Error).message); } };
  const setStatus = (ids: number[], status: string) => run(() => act('/smart-skip/status', { ids, status }));
  const save = () => {
    if (!edit) return;
    const s = parseTime(edit.start); const e = parseTime(edit.end);
    if (s === null || e === null) { setErr('Usa segundos (95) o mm:ss (1:35).'); return; }
    void run(async () => { await put(`/smart-skip/episodes/${edit.episodeId}`, { confirm: true, kind: edit.kind, start: s, end: e }); setEdit(null); });
  };
  const segOf = (e: SegmentEpisodeDto, k: SegmentKind) => e.segments.find((s) => s.kind === k);
  return (
    <Card title={name} subtitle="Aprueba, corrige o desactiva los intervalos. Un intervalo editado a mano queda aprobado." className="mt-3"
      actions={<div className="flex flex-wrap items-center gap-2">
        {seasons.map((s) => <Button key={s} variant={s === season ? 'primary' : 'default'} onClick={() => setSeason(s)}>T{s}</Button>)}
        <Button disabled={!ffmpeg} onClick={() => void run(() => act(`/smart-skip/series/${seriesId}/analyze`, { season }))}><RefreshCw className="h-3.5 w-3.5" /> Reprocesar temporada</Button>
        <label className="text-[0.6875rem] text-[#7d8aa3]">Confianza ≥ <input className={`${inputCls} w-16`} type="number" min={0} max={1} step={0.05} value={minConf} onChange={(e) => setMinConf(Number(e.target.value))} /></label>
        <Button variant="primary" onClick={() => void run(() => act(`/smart-skip/series/${seriesId}/approve`, { minConfidence: minConf }))}><Check className="h-3.5 w-3.5" /> Aprobar pendientes</Button>
      </div>}>
      {err && <Notice tone="red">{err}</Notice>}
      {!d.data ? <Spinner /> : shown.length === 0 ? <Empty>Sin episodios.</Empty> : (
        <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><Th>Ep.</Th><Th>Título</Th>{(['intro', 'recap', 'credits'] as const).map((k) => <Th key={k}>{KIND[k]}</Th>)}<Th>Análisis</Th></tr></thead>
          <tbody>{shown.map((e) => (
            <tr key={e.episodeId} className="border-t border-[#1b2638] align-top">
              <Td>{e.number}</Td><Td className="max-w-[14rem] truncate" title={e.title}>{e.title}</Td>
              {(['intro', 'recap', 'credits'] as const).map((k) => { const s = segOf(e, k); return (
                <Td key={k}>
                  {s ? (
                    <div className="space-y-1">
                      <div className="tabular-nums">{formatTime(s.start)} – {formatTime(s.end)} <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge></div>
                      <div className="text-[0.6875rem] text-[#7d8aa3]">{s.source === 'manual' ? 'manual' : `auto · confianza ${s.confidence ?? '—'}`}</div>
                      <div className="flex flex-wrap gap-1">
                        {s.status !== 'approved' && <Button onClick={() => void setStatus([s.id], 'approved')}><Check className="h-3 w-3" /></Button>}
                        {s.status !== 'disabled' && <Button onClick={() => void setStatus([s.id], 'disabled')} title="Desactivar (no se ofrece al reproducir)"><X className="h-3 w-3" /></Button>}
                        <Button onClick={() => setEdit({ episodeId: e.episodeId, kind: k, start: String(s.start), end: String(s.end) })}>Editar</Button>
                        <Button title="Aplicar este intervalo a toda la temporada" onClick={() => void run(() => act('/smart-skip/apply', { source: e.episodeId, kind: k, targets: shown.map((x) => x.episodeId) }))}>A la temporada</Button>
                        <Button title="Quitar" onClick={() => void run(() => adminFetch(`/smart-skip/episodes/${e.episodeId}/${k}`, { method: 'DELETE', body: { confirm: true } }))}><Eraser className="h-3 w-3" /></Button>
                      </div>
                    </div>
                  ) : <Button onClick={() => setEdit({ episodeId: e.episodeId, kind: k, start: '', end: '' })}>Definir</Button>}
                </Td>); })}
              <Td className="text-[0.6875rem] text-[#7d8aa3]">{e.analyzed ? (e.result === 'detected' ? 'Detectado' : e.result === 'none' ? 'Sin tramo repetido' : e.result) : 'Sin analizar'}{e.note && <div title={e.note} className="max-w-[16rem] truncate">{e.note}</div>}</Td>
            </tr>))}</tbody></table></div>
      )}
      {edit && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md border border-[#27334b] p-3">
          <span className="text-[0.8125rem]">{KIND[edit.kind]} · episodio</span>
          <label className="text-[0.6875rem] text-[#7d8aa3]">Inicio<input className={`${inputCls} ml-1 w-24`} value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} placeholder="0:35" /></label>
          <label className="text-[0.6875rem] text-[#7d8aa3]">Fin<input className={`${inputCls} ml-1 w-24`} value={edit.end} onChange={(e) => setEdit({ ...edit, end: e.target.value })} placeholder="2:05" /></label>
          <Button variant="primary" onClick={save}><Save className="h-3.5 w-3.5" /> Guardar y aprobar</Button>
          <Button onClick={() => setEdit(null)}>Cancelar</Button>
          <a className="text-[0.6875rem] text-[#5b9bff]" href={`/watch/${edit.episodeId}`} target="_blank" rel="noreferrer"><Play className="mr-1 inline h-3 w-3" />Abrir en el reproductor</a>
        </div>
      )}
    </Card>
  );
}
