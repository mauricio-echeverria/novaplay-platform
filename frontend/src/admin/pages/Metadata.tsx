import type { MetadataCoverage } from '@contracts/admin';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Card, Empty, Loading, PageHeader, Segmented, Stat, Td, Th } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { num } from '../services/format';

type Filter = 'incomplete' | 'all';
const pct = (a: number, b: number) => (b === 0 ? 'N/D' : `${Math.round((a / b) * 100)} %`);
const tone = (p: number) => (p >= 90 ? 'green' : p >= 50 ? 'yellow' : 'red');

export default function MetadataPage() {
  const { data, error } = usePoll<MetadataCoverage>('/metadata/coverage', 60_000);
  const [filter, setFilter] = useState<Filter>('incomplete');
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.series
      .filter((r) => (filter === 'all' ? true : !r.hasDescription || !r.hasGenres || r.titledPct < 100 || r.describedPct < 100))
      .filter((r) => !s || r.name.toLowerCase().includes(s));
  }, [data, filter, q]);
  if (!data) return <Loading error={error} />;
  const t = data.totals;
  return (
    <>
      <PageHeader title="Metadatos" subtitle="Cobertura real del catálogo (metadata.json y episodes.json). Los títulos no se inventan: se completan por serie desde fuentes verificables." />
      <Card className="mb-3">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Series con descripción" value={pct(t.seriesWithDescription, t.series)} sub={`${num(t.seriesWithDescription)} de ${num(t.series)}`} />
          <Stat label="Series con géneros" value={pct(t.seriesWithGenres, t.series)} sub={`${num(t.seriesWithGenres)} de ${num(t.series)}`} />
          <Stat label="Episodios con título real" value={pct(t.episodesTitled, t.episodes)} sub={`${num(t.episodesTitled)} de ${num(t.episodes)}`} />
          <Stat label="Episodios con descripción" value={pct(t.episodesDescribed, t.episodes)} sub={`${num(t.episodesDescribed)} de ${num(t.episodes)}`} />
        </div>
      </Card>
      <Card
        title="Cobertura por serie"
        subtitle="Ordenadas de menos a más completas"
        actions={<div className="flex flex-wrap items-center gap-2">
          <input aria-label="Buscar serie" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" className="h-8 rounded-md border border-[#27334b] bg-[#0b111c] px-2 text-[0.8125rem] text-[#dbe3f1]" />
          <Segmented label="Filtro" value={filter} onChange={setFilter} options={[{ value: 'incomplete', label: 'Incompletas' }, { value: 'all', label: 'Todas' }]} />
        </div>}
      >
        {rows.length === 0 ? <Empty>Nada que mostrar con este filtro.</Empty> : (
          <div className="-mx-4 max-h-[32rem] overflow-auto">
            <table className="w-full">
              <thead><tr><Th>Serie</Th><Th>Episodios</Th><Th>Descripción</Th><Th>Géneros</Th><Th>Títulos</Th><Th>Sinopsis</Th></tr></thead>
              <tbody className="divide-y divide-[#1b2436]">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <Td><Link to={`/admin/metadata/${r.id}`} className="text-[#a78bfa] hover:underline">{r.name}</Link></Td>
                    <Td>{num(r.episodes)}</Td>
                    <Td><Badge tone={r.hasDescription ? 'green' : 'red'}>{r.hasDescription ? 'Sí' : 'Falta'}</Badge></Td>
                    <Td><Badge tone={r.hasGenres ? 'green' : 'red'}>{r.hasGenres ? 'Sí' : 'Falta'}</Badge></Td>
                    <Td><Badge tone={tone(r.titledPct)}>{r.titledPct} %</Badge></Td>
                    <Td><Badge tone={tone(r.describedPct)}>{r.describedPct} %</Badge></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
