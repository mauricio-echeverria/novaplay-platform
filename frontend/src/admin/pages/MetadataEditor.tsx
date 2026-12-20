import { ArrowLeft, Download, History, Pencil, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, Card, Empty, Loading, Modal, Notice, PageHeader, Segmented, Stat, Td, Th, inputCls } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post, put } from '../services/api';
import { dateTime, num } from '../services/format';

interface SavedEpisode { title?: string; originalTitle?: string; description?: string; airDate?: string; titleOrigin?: string }
interface EditorData {
  id: string;
  name: string;
  series: Record<string, unknown>;
  sources: string[];
  episodes: Array<{ key: string; id: string; season: number; number: number; fileName: string; available: boolean; effectiveTitle: string; hasTitle: boolean; saved: SavedEpisode | null; status: 'complete' | 'no-title' | 'no-synopsis' | 'empty' }>;
  history: Array<{ file: 'metadata' | 'episodes'; version: string; at: number; actor: string; absent: boolean }>;
}
interface Preview {
  applied: boolean;
  add: Array<{ key: string; fields: string[] }>;
  conflicts: Array<{ key: string; field: string; current: string; incoming: string }>;
  unchanged: number;
  rejected: Array<{ key: string; reason: string }>;
  written?: number;
  skipped?: number;
}

const STATUS: Record<EditorData['episodes'][number]['status'], { label: string; tone: 'green' | 'yellow' | 'red' }> = {
  complete: { label: 'Completo', tone: 'green' }, 'no-synopsis': { label: 'Sin sinopsis', tone: 'yellow' }, 'no-title': { label: 'Sin título', tone: 'red' }, empty: { label: 'Sin datos', tone: 'red' },
};
const SERIES_TYPES = [['', '—'], ['series', 'Serie'], ['movie', 'Película'], ['ova', 'OVA'], ['special', 'Especial']];
const STATUSES = [['', '—'], ['finished', 'Finalizada'], ['ongoing', 'En emisión']];
const ORIGINS = [['', '—'], ['latam', 'Latinoamérica'], ['spain', 'España'], ['original', 'Original conservado'], ['translation', 'Traducción propia']];
const errText = (e: unknown) => (e as Error).message || 'Error';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-[0.6875rem] uppercase tracking-wider text-[#7d8aa3]">{label}<div className="mt-1 text-[0.8125rem] normal-case tracking-normal text-[#dbe3f1]">{children}</div></label>;
}

export default function MetadataEditorPage() {
  const { id = '' } = useParams();
  const { data, error, reload } = usePoll<EditorData>(`/metadata/series/${id}`);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [confirmSeries, setConfirmSeries] = useState<Record<string, unknown> | null>(null);
  const [filter, setFilter] = useState<'all' | 'no-title' | 'no-synopsis' | 'incomplete'>('incomplete');
  const [q, setQ] = useState('');
  const [season, setSeason] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<string[] | null>(null);
  const [draft, setDraft] = useState<Record<string, SavedEpisode>>({});
  const [overwrite, setOverwrite] = useState(false);
  const [importText, setImportText] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmImport, setConfirmImport] = useState(false);
  const [restoreV, setRestoreV] = useState<EditorData['history'][number] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const initial = useMemo(() => {
    const s = data?.series ?? {};
    const str = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : '');
    return { title: str('title'), originalTitle: str('originalTitle'), description: str('description'), genres: Array.isArray(s.genres) ? (s.genres as string[]).join(', ') : '', year: typeof s.year === 'number' ? String(s.year) : '', type: str('type'), studio: str('studio'), contentRating: str('contentRating'), status: str('status'), director: str('director'), country: str('country'), releaseDate: str('releaseDate'), contentType: str('contentType') };
  }, [data]);
  const f = form ?? initial;
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });

  const rows = useMemo(() => (data?.episodes ?? []).filter((e) => {
    const s = q.trim().toLowerCase();
    if (s && !`${e.key} ${e.effectiveTitle} ${e.saved?.description ?? ''}`.toLowerCase().includes(s)) return false;
    if (season !== 'all' && String(e.season) !== season) return false;
    if (filter === 'no-title') return e.status === 'no-title' || e.status === 'empty';
    if (filter === 'no-synopsis') return e.status === 'no-synopsis' || e.status === 'empty' || e.status === 'no-title';
    if (filter === 'incomplete') return e.status !== 'complete';
    return true;
  }), [data, q, season, filter]);

  if (!data) return <Loading error={error} />;
  const seasons = [...new Set(data.episodes.map((e) => e.season))];
  const withTitle = data.episodes.filter((e) => e.hasTitle).length;
  const withSyn = data.episodes.filter((e) => e.saved?.description).length;

  const changedPatch = (): Record<string, unknown> => {
    const patch: Record<string, unknown> = {};
    for (const k of Object.keys(initial) as Array<keyof typeof initial>) {
      if (f[k] === initial[k]) continue;
      const v = f[k]!.trim();
      patch[k] = v === '' ? null : k === 'year' ? Number(v) : k === 'genres' ? v.split(',').map((g) => g.trim()).filter(Boolean) : v;
    }
    return patch;
  };
  const run = async (fn: () => Promise<string>) => {
    try { setMsg({ tone: 'green', text: await fn() }); reload(); } catch (e) { setMsg({ tone: 'red', text: errText(e) }); }
  };
  const saveSeries = () => run(async () => {
    const r = await put<{ changed: string[] }>(`/metadata/series/${id}`, { patch: confirmSeries, confirm: true });
    setConfirmSeries(null); setForm(null);
    return `Guardado (${r.changed.join(', ') || 'sin cambios'}). El catálogo ya está actualizado.`;
  }).finally(() => setConfirmSeries(null));

  const openEdit = (keys: string[]) => {
    setDraft(Object.fromEntries(keys.map((k) => [k, { ...(data.episodes.find((e) => e.key === k)?.saved ?? {}) }])));
    setEdit(keys);
  };
  const saveEpisodes = () => run(async () => {
    const changes: Record<string, SavedEpisode> = {};
    for (const k of edit ?? []) {
      const cur = data.episodes.find((e) => e.key === k)?.saved ?? {};
      const d = draft[k] ?? {};
      const diff: SavedEpisode = {};
      for (const fld of ['title', 'originalTitle', 'description', 'airDate', 'titleOrigin'] as const) if ((d[fld] ?? '') !== (cur[fld] ?? '') && (d[fld] ?? '') !== '') diff[fld] = d[fld];
      if (Object.keys(diff).length) changes[k] = diff;
    }
    if (!Object.keys(changes).length) { setEdit(null); return 'Sin cambios.'; }
    const r = await put<{ written: number; skipped: number; rejected: Array<{ key: string; reason: string }> }>(`/metadata/series/${id}/episodes`, { changes, confirm: true, overwrite: true });
    setEdit(null); setPicked(new Set());
    return `${r.written} episodio(s) guardados${r.rejected.length ? `; rechazados: ${r.rejected.map((x) => x.key).join(', ')}` : ''}.`;
  });

  const doPreview = async () => {
    try {
      const draftJson = JSON.parse(importText) as unknown;
      setPreview(await post<Preview>(`/metadata/series/${id}/import`, { draft: draftJson }));
      setMsg(null);
    } catch (e) { setPreview(null); setMsg({ tone: 'red', text: e instanceof SyntaxError ? 'El JSON no es válido.' : errText(e) }); }
  };
  const doImport = () => run(async () => {
    const r = await post<Preview>(`/metadata/series/${id}/import`, { draft: JSON.parse(importText), apply: true, confirm: true, overwrite });
    setPreview(null); setImportText(''); setConfirmImport(false);
    return `Importación aplicada: ${r.written} episodio(s) escritos${r.skipped ? `, ${r.skipped} valor(es) existentes conservados` : ''}.`;
  }).finally(() => setConfirmImport(false));
  const doExport = async () => {
    const res = await fetch(`/api/admin/metadata/series/${id}/export`, { credentials: 'same-origin' });
    if (!res.ok) { setMsg({ tone: 'red', text: 'No se pudo exportar.' }); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `episodes-${data.name.replace(/\W+/g, '_')}.json` });
    a.click();
    URL.revokeObjectURL(url);
  };
  const doRestore = () => run(async () => {
    await post(`/metadata/series/${id}/restore`, { file: restoreV!.file, version: restoreV!.version, confirm: true });
    setRestoreV(null);
    return 'Versión restaurada (la anterior quedó en el historial).';
  }).finally(() => setRestoreV(null));

  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const patch = changedPatch();

  return (
    <>
      <PageHeader title={data.name} subtitle="Editor de metadatos. Escribe en metadata.json / episodes.json (con copia previa); nunca renombra ni toca los vídeos." actions={<Link to="/admin/metadata"><Button><ArrowLeft className="h-4 w-4" /> Cobertura</Button></Link>} />
      {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <Card className="mb-3" title="Serie" subtitle="Vacía un campo para eliminarlo. Los campos que esta pantalla no edita se conservan."
        actions={<Button variant="primary" disabled={Object.keys(patch).length === 0} onClick={() => setConfirmSeries(patch)}>Guardar…</Button>}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Título"><input className={`${inputCls} w-full`} value={f.title} maxLength={200} onChange={(e) => set('title', e.target.value)} /></Field>
          <Field label="Título original"><input className={`${inputCls} w-full`} value={f.originalTitle} maxLength={200} onChange={(e) => set('originalTitle', e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="Descripción"><textarea className={`${inputCls} h-24 w-full py-1.5`} value={f.description} maxLength={2000} onChange={(e) => set('description', e.target.value)} /></Field></div>
          <Field label="Géneros (separados por coma, máx. 8)"><input className={`${inputCls} w-full`} value={f.genres} onChange={(e) => set('genres', e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Año"><input className={`${inputCls} w-full`} inputMode="numeric" value={f.year} onChange={(e) => set('year', e.target.value.replace(/\D/g, '').slice(0, 4))} /></Field>
            <Field label="Clasificación"><input className={`${inputCls} w-full`} value={f.contentRating} maxLength={20} onChange={(e) => set('contentRating', e.target.value)} /></Field>
          </div>
          <Field label="Estudio"><input className={`${inputCls} w-full`} value={f.studio} maxLength={120} onChange={(e) => set('studio', e.target.value)} /></Field>
          <div className="grid grid-cols-3 gap-3 md:col-span-2">
            <Field label="Director (cine)"><input className={`${inputCls} w-full`} value={f.director} maxLength={160} onChange={(e) => set('director', e.target.value)} /></Field>
            <Field label="País de origen"><input className={`${inputCls} w-full`} value={f.country} maxLength={80} onChange={(e) => set('country', e.target.value)} /></Field>
            <Field label="Estreno (AAAA-MM-DD)"><input className={`${inputCls} w-full`} value={f.releaseDate} maxLength={10} placeholder="2012-07-21" onChange={(e) => set('releaseDate', e.target.value)} /></Field>
          </div>
          <Field label="Tipo (animación / acción real)"><select className={`${inputCls} w-full`} value={f.contentType} onChange={(e) => set('contentType', e.target.value)}>{[['', 'Sin definir'], ['anime', 'Anime'], ['western-animation', 'Animación occidental'], ['live-action', 'Acción real'], ['tv', 'Serie de TV']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipo de contenido"><select className={`${inputCls} w-full`} value={f.type} onChange={(e) => set('type', e.target.value)}>{SERIES_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Estado"><select className={`${inputCls} w-full`} value={f.status} onChange={(e) => set('status', e.target.value)}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          </div>
        </div>
        {data.sources.length > 0 && <p className="mt-3 text-[0.75rem] text-[#7d8aa3]">Fuentes registradas: {data.sources.join(' · ')}</p>}
      </Card>

      <Card className="mb-3" title="Episodios" subtitle={`${num(withTitle)}/${num(data.episodes.length)} con título · ${num(withSyn)}/${num(data.episodes.length)} con sinopsis`}
        actions={<div className="flex flex-wrap items-center gap-2">
          <input aria-label="Buscar episodio" placeholder="Buscar…" className={`${inputCls} w-36`} value={q} onChange={(e) => setQ(e.target.value)} />
          {seasons.length > 1 && <select aria-label="Temporada" className={inputCls} value={season} onChange={(e) => setSeason(e.target.value)}><option value="all">Todas las temporadas</option>{seasons.map((s) => <option key={s} value={s}>{s === 0 ? 'Especiales' : `Temporada ${s}`}</option>)}</select>}
          <Segmented label="Filtro" value={filter} onChange={setFilter} options={[{ value: 'incomplete', label: 'Incompletos' }, { value: 'no-title', label: 'Sin título' }, { value: 'no-synopsis', label: 'Sin sinopsis' }, { value: 'all', label: 'Todos' }]} />
          <Button disabled={picked.size === 0} onClick={() => openEdit([...picked])}><Pencil className="h-4 w-4" /> Editar {picked.size || ''} seleccionados</Button>
        </div>}>
        {rows.length === 0 ? <Empty>Ningún episodio coincide con este filtro.</Empty> : (
          <div className="-mx-4 max-h-[32rem] overflow-auto">
            <table className="w-full">
              <thead><tr><Th><input type="checkbox" aria-label="Seleccionar todos" checked={rows.length > 0 && rows.every((r) => picked.has(r.key))} onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((r) => r.key)) : new Set())} /></Th><Th>Episodio</Th><Th>Título</Th><Th>Sinopsis</Th><Th>Estado</Th><Th>Acción</Th></tr></thead>
              <tbody className="divide-y divide-[#1b2436]">
                {rows.map((e) => (
                  <tr key={e.key}>
                    <Td><input type="checkbox" aria-label={`Seleccionar ${e.key}`} checked={picked.has(e.key)} onChange={() => toggle(e.key)} /></Td>
                    <Td className="whitespace-nowrap font-mono text-[0.75rem]" title={e.fileName}>{e.key}{!e.available && <span className="ml-1 text-red-400" title="Archivo vacío">●</span>}</Td>
                    <Td className={e.hasTitle ? '' : 'text-[#5d6b85]'}>{e.effectiveTitle}</Td>
                    <Td className="max-w-[22rem] truncate text-[#9aa7bd]" title={e.saved?.description}>{e.saved?.description ?? <span className="text-[#5d6b85]">—</span>}</Td>
                    <Td><Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge></Td>
                    <Td><Button onClick={() => openEdit([e.key])} aria-label={`Editar ${e.key}`}><Pencil className="h-3.5 w-3.5" /></Button></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Importar / exportar" subtitle="Borrador JSON: { sources, episodes: { S01E01: { title, description, … } } }"
          actions={<Button onClick={doExport}><Download className="h-4 w-4" /> Exportar</Button>}>
          <textarea aria-label="JSON a importar" className={`${inputCls} h-28 w-full py-1.5 font-mono text-[0.75rem]`} placeholder='{"episodes": {"S01E01": {"title": "…"}}}' value={importText} onChange={(e) => { setImportText(e.target.value); setPreview(null); }} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then((t) => { setImportText(t); setPreview(null); }); e.target.value = ''; }} />
            <Button onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Cargar archivo</Button>
            <Button variant="primary" disabled={!importText.trim()} onClick={doPreview}>Previsualizar</Button>
          </div>
          {preview && (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-4 gap-2"><Stat label="Nuevos" value={preview.add.length} tone="green" /><Stat label="Conflictos" value={preview.conflicts.length} tone={preview.conflicts.length ? 'yellow' : undefined} /><Stat label="Iguales" value={preview.unchanged} /><Stat label="Rechazados" value={preview.rejected.length} tone={preview.rejected.length ? 'red' : undefined} /></div>
              {preview.conflicts.length > 0 && (
                <div className="max-h-40 overflow-auto rounded border border-[#1b2436] p-2 text-[0.75rem]">
                  {preview.conflicts.slice(0, 50).map((c, i) => <div key={i}><span className="font-mono">{c.key}</span> {c.field}: <span className="text-[#9aa7bd]">«{c.current}»</span> → <span className="text-white">«{c.incoming}»</span></div>)}
                </div>
              )}
              {preview.rejected.length > 0 && <Notice tone="yellow">Rechazados: {preview.rejected.slice(0, 8).map((r) => `${r.key} (${r.reason})`).join('; ')}</Notice>}
              {preview.conflicts.length > 0 && <label className="flex items-center gap-2 text-[0.8125rem]"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Autorizo sobrescribir los {preview.conflicts.length} valores existentes (si no, se conservan)</label>}
              <Button variant="primary" disabled={preview.add.length === 0 && !(overwrite && preview.conflicts.length)} onClick={() => setConfirmImport(true)}>Aplicar importación…</Button>
            </div>
          )}
        </Card>
        <Card title="Historial" subtitle="Cada cambio guarda antes una copia. Restaurar también es reversible." actions={<History className="h-4 w-4 text-[#7d8aa3]" />}>
          {data.history.length === 0 ? <Empty>Aún no hay cambios guardados desde el panel.</Empty> : (
            <ul className="max-h-72 divide-y divide-[#1b2436] overflow-auto">
              {data.history.map((h) => (
                <li key={`${h.file}-${h.version}`} className="flex items-center justify-between gap-2 py-2 text-[0.8125rem]">
                  <span><Badge tone={h.file === 'metadata' ? 'blue' : 'purple'}>{h.file === 'metadata' ? 'serie' : 'episodios'}</Badge> <span className="ml-1">{dateTime(h.at)}</span>{h.absent && <span className="ml-1 text-[#7d8aa3]">(no existía)</span>}</span>
                  <Button onClick={() => setRestoreV(h)}>Restaurar</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {confirmSeries && (
        <Modal title="Confirmar cambios de la serie" onClose={() => setConfirmSeries(null)} footer={<><Button onClick={() => setConfirmSeries(null)}>Cancelar</Button><Button variant="primary" onClick={saveSeries}>Guardar</Button></>}>
          Se modificará metadata.json (copia previa en el historial) y el catálogo se actualizará de inmediato. Campos: <strong>{Object.keys(confirmSeries).join(', ')}</strong>.
        </Modal>
      )}
      {edit && (
        <Modal wide title={edit.length === 1 ? `Editar ${edit[0]}` : `Editar ${edit.length} episodios`} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancelar</Button><Button variant="primary" onClick={saveEpisodes}>Guardar</Button></>}>
          <p className="text-[#9aa7bd]">Se guardan solo los campos que cambies. No se inventan títulos: anota la fuente en «Importar».</p>
          <div className="space-y-3">
            {edit.map((k) => (
              <div key={k} className="rounded border border-[#1b2436] p-3">
                <div className="mb-2 font-mono text-[0.75rem] text-[#a78bfa]">{k} · {data.episodes.find((e) => e.key === k)?.fileName}</div>
                <div className="grid gap-2 md:grid-cols-2">
                  <Field label="Título"><input className={`${inputCls} w-full`} maxLength={200} value={draft[k]?.title ?? ''} onChange={(e) => setDraft({ ...draft, [k]: { ...draft[k], title: e.target.value } })} /></Field>
                  <Field label="Título original"><input className={`${inputCls} w-full`} maxLength={200} value={draft[k]?.originalTitle ?? ''} onChange={(e) => setDraft({ ...draft, [k]: { ...draft[k], originalTitle: e.target.value } })} /></Field>
                  <div className="md:col-span-2"><Field label="Sinopsis"><textarea className={`${inputCls} h-16 w-full py-1.5`} maxLength={1200} value={draft[k]?.description ?? ''} onChange={(e) => setDraft({ ...draft, [k]: { ...draft[k], description: e.target.value } })} /></Field></div>
                  <Field label="Fecha de estreno (AAAA-MM-DD)"><input className={`${inputCls} w-full`} placeholder="2024-04-13" value={draft[k]?.airDate ?? ''} onChange={(e) => setDraft({ ...draft, [k]: { ...draft[k], airDate: e.target.value } })} /></Field>
                  <Field label="Origen del título"><select className={`${inputCls} w-full`} value={draft[k]?.titleOrigin ?? ''} onChange={(e) => setDraft({ ...draft, [k]: { ...draft[k], titleOrigin: e.target.value } })}>{ORIGINS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {confirmImport && preview && (
        <Modal title="Aplicar importación" onClose={() => setConfirmImport(false)} footer={<><Button onClick={() => setConfirmImport(false)}>Cancelar</Button><Button variant="primary" onClick={doImport}>Aplicar</Button></>}>
          Se añadirán {preview.add.length} episodio(s) nuevos{overwrite ? ` y se sobrescribirán ${preview.conflicts.length} valor(es) existentes` : `; los ${preview.conflicts.length} valor(es) en conflicto se conservarán`}. Se guarda una copia previa en el historial.
        </Modal>
      )}
      {restoreV && (
        <Modal title="Restaurar versión" onClose={() => setRestoreV(null)} footer={<><Button onClick={() => setRestoreV(null)}>Cancelar</Button><Button variant="primary" onClick={doRestore}>Restaurar</Button></>}>
          Se restaurará {restoreV.file === 'metadata' ? 'metadata.json' : 'episodes.json'} al estado del {dateTime(restoreV.at)}. El estado actual se guarda antes en el historial.
        </Modal>
      )}
    </>
  );
}
