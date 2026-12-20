import type { AnalyticsResponse } from '@contracts/admin';
import { useState } from 'react';
import { BarChart, HBar } from '../charts/charts';
import { Card, Empty, Loading, Notice, PageHeader, Segmented, Stat, Td, Th } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { bytes, dateTime, num } from '../services/format';

export default function AnalyticsPage() {
  const [days, setDays] = useState<7 | 30>(7);
  const { data, error } = usePoll<AnalyticsResponse>(`/analytics?days=${days}`, 60_000);
  if (!data) return <Loading error={error} />;
  const t = data.totals;
  const none = t.playbacksStarted === 0;
  return (
    <>
      <PageHeader title="Analítica de uso" subtitle="Calculada solo con eventos y posiciones reales del reproductor. El tiempo visto excluye pausas y saltos." actions={<Segmented label="Periodo" value={String(days) as '7' | '30'} onChange={(v) => setDays(Number(v) as 7 | 30)} options={[{ value: '7', label: '7 días' }, { value: '30', label: '30 días' }]} />} />
      {none && <div className="mb-3"><Notice tone="blue">Todavía no hay reproducciones registradas en este periodo. Las estadísticas empiezan a acumularse desde que el servidor registra sesiones; no se inventan datos históricos.</Notice></div>}
      <Card className="mb-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
          <Stat label="Horas vistas" value={num(t.watchedHours, 1)} sub={t.trendPct != null ? `${t.trendPct > 0 ? '+' : ''}${t.trendPct}% vs. periodo anterior` : 'sin periodo anterior'} tone="green" />
          <Stat label="Iniciadas" value={num(t.playbacksStarted)} sub="reproducciones abiertas" />
          <Stat label="Completadas" value={num(t.playbacksCompleted)} sub="llegaron al final" />
          <Stat label="Errores" value={num(t.errors)} tone={t.errors ? 'red' : undefined} />
          <Stat label="Tráfico de medios" value={bytes(t.mediaBytes)} sub="atribuido a reproducciones" />
          <Stat label="Servido (total)" value={bytes(t.homeflixBytes)} sub="agregados por hora" />
          <Stat label="Pico simultáneo" value={num(t.peakConcurrent)} />
          <Stat label="Medios / hora" value={t.watchedHours > 0 ? bytes(t.mediaBytes / t.watchedHours) : 'N/D'} />
        </div>
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Horas vistas por día"><BarChart tone="green" data={data.perDay.map((d) => ({ label: d.day.slice(5), value: d.hours }))} format={(v) => `${v.toFixed(1)} h`} labelEvery={days === 7 ? 1 : 5} /></Card>
        <Card title="Horas de mayor uso" subtitle="Por hora de inicio de la reproducción (hora local del servidor)"><BarChart tone="blue" data={data.byHour.map((d) => ({ label: String(d.hour), value: d.hours }))} format={(v) => `${v.toFixed(1)} h`} labelEvery={3} /></Card>
        {data.byKind && (
          <Card title="Series vs películas">
            <HBar tone="purple" format={(v) => `${v.toFixed(1)} h`} items={[{ label: 'Series', value: data.byKind.series.hours, sub: `${data.byKind.series.plays} reproducciones` }, { label: 'Películas', value: data.byKind.movies.hours, sub: `${data.byKind.movies.plays} reproducciones` }]} />
          </Card>
        )}
        {data.topMovies && data.topMovies.length > 0 && <Card title="Películas más vistas"><HBar tone="green" format={(v) => `${v.toFixed(1)} h`} items={data.topMovies.map((s) => ({ label: s.name, value: s.hours, sub: `${s.plays} reproducciones · ${s.completed} completadas` }))} /></Card>}
        <Card title="Series más vistas">{data.topSeries.length === 0 ? <Empty>Sin datos</Empty> : <HBar tone="green" format={(v) => `${v.toFixed(1)} h`} items={data.topSeries.map((s) => ({ label: s.name, value: s.hours, sub: `${s.plays} reproducciones · ${s.completed} completadas` }))} />}</Card>
        <Card title="Episodios más vistos">{data.topEpisodes.length === 0 ? <Empty>Sin datos</Empty> : <HBar tone="blue" format={(v) => `${v.toFixed(1)} h`} items={data.topEpisodes.map((e) => ({ label: e.label, value: e.hours, sub: `${e.plays} reproducciones` }))} />}</Card>
        <Card title="Reproducciones por dispositivo" subtitle="Dispositivo = navegador concreto, no persona">{data.byDevice.length === 0 ? <Empty>Sin datos</Empty> : <HBar tone="purple" format={(v) => `${v.toFixed(1)} h`} items={data.byDevice.map((d) => ({ label: d.name, value: d.hours, sub: `${d.plays} reproducciones` }))} />}</Card>
        <Card title="Reproducciones y simultaneidad por día">
          <div className="-mx-4 max-h-64 overflow-auto"><table className="w-full"><thead><tr><Th>Día</Th><Th>Reprod.</Th><Th>Horas</Th><Th>Pico</Th><Th>Errores</Th></tr></thead>
            <tbody className="divide-y divide-[#1b2436]">{[...data.perDay].reverse().map((d) => <tr key={d.day}><Td>{d.day}</Td><Td className="tabular-nums">{d.plays}</Td><Td className="tabular-nums">{d.hours.toFixed(1)}</Td><Td className="tabular-nums">{d.peak}</Td><Td className="tabular-nums">{d.errors}</Td></tr>)}</tbody></table></div>
        </Card>
      </div>
      <Card className="mt-3" title="Errores de reproducción recientes">
        {data.recentErrors.length === 0 ? <Empty>Sin errores en este periodo.</Empty> : <ul className="space-y-1 text-[0.8125rem]">{data.recentErrors.map((e, i) => <li key={i} className="flex gap-3"><span className="shrink-0 text-[#7d8aa3]">{dateTime(e.ts)}</span><span className="text-[#f87171]">{e.detail}</span></li>)}</ul>}
      </Card>
    </>
  );
}
