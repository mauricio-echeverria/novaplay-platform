import type { DuplicateStatus } from '@contracts/admin';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Meter, Notice, Stat } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { bytes, dateTime, num } from '../services/format';

export default function LibraryDuplicates() {
  const [running, setRunning] = useState(false);
  const { data, error, reload } = usePoll<DuplicateStatus>('/library/duplicates', running ? 1500 : 0);
  const [err, setErr] = useState<string | null>(null);
  const live = data?.state === 'running';
  useEffect(() => { if (data) setRunning(live); }, [data, live]);
  if (!data) return <Loading error={error} />;
  const start = async () => { setErr(null); try { await post('/library/duplicates/scan'); setRunning(true); reload(); } catch (e) { setErr((e as Error).message); } };
  const rep = data.report;
  const p = data.progress;
  return (
    <>
      <Card className="mb-3" title="Detección de duplicados exactos" subtitle="Agrupa por tamaño y solo calcula SHA-256 de los candidatos; reutiliza hashes ya calculados. La reproducción tiene prioridad."
        actions={<Button variant="primary" disabled={live} onClick={() => void start()}>{live ? 'Analizando…' : 'Buscar duplicados'}</Button>}>
        {live && p && <div className="mb-3"><Meter value={p.totalBytes ? (p.hashedBytes / p.totalBytes) * 100 : 0} tone="purple" label="Progreso de hash" /><p className="mt-1 text-[0.75rem] text-[#9aa7bd]">{p.hashedFiles}/{p.totalFiles} archivos · {bytes(p.hashedBytes)} de {bytes(p.totalBytes)}</p></div>}
        {data.state === 'failed' && <Notice tone="red">{data.error ?? 'El análisis falló.'}</Notice>}
        {err && <Notice tone="red">{err}</Notice>}
        {!rep ? <Empty>Aún no se ha ejecutado ningún análisis.</Empty> : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
              <Stat label="Archivos revisados" value={num(rep.scannedFiles)} /><Stat label="Candidatos (mismo tamaño)" value={num(rep.candidateFiles)} /><Stat label="Hashes calculados" value={num(rep.hashedFiles)} sub={`${num(rep.reusedHashes)} reutilizados`} />
              <Stat label="Grupos idénticos" value={num(rep.exact.length)} tone={rep.exact.length ? 'yellow' : 'green'} /><Stat label="Espacio liberable" value={bytes(rep.reclaimableBytes)} /><Stat label="Duración" value={`${(rep.tookMs / 1000).toFixed(1)} s`} sub={dateTime(rep.generatedAt)} />
            </div>
            <p className="mt-3 text-[0.75rem] text-[#7d8aa3]">{rep.note}</p>
          </>
        )}
      </Card>
      {rep && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card title="Duplicados exactos (contenido idéntico)">
            {rep.exact.length === 0 ? <Empty>Ninguno.</Empty> : (
              <ul className="max-h-96 space-y-3 overflow-auto">
                {rep.exact.slice(0, 50).map((g) => (
                  <li key={g.sha256} className="rounded border border-[#1b2436] p-2 text-[0.8125rem]">
                    <div className="mb-1 flex items-center gap-2"><Badge tone={g.sameEpisode ? 'yellow' : 'red'}>{g.sameEpisode ? 'Copia sobrante' : 'Mismo contenido en episodios distintos'}</Badge><span className="text-[#7d8aa3]">{bytes(g.size)} · liberable {bytes(g.reclaimableBytes)}</span></div>
                    {g.files.map((f) => <div key={f.episodeId} className="truncate text-[#c3cde0]">{f.series} · <span className="font-mono text-[0.75rem]">{f.code}</span> <span className="text-[#7d8aa3]">{f.file}</span></div>)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Numeración duplicada / versiones alternativas" subtitle="Mismo episodio con más de un archivo (no implica contenido idéntico)">
            {rep.numbering.length === 0 ? <Empty>Ninguna.</Empty> : <ul className="max-h-96 list-disc space-y-1 overflow-auto pl-4 text-[0.8125rem]">{rep.numbering.slice(0, 80).map((n, i) => <li key={i}><strong>{n.series}</strong>: {n.message}</li>)}</ul>}
          </Card>
        </div>
      )}
    </>
  );
}
