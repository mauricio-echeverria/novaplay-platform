import type { ArtworkDetail, TmdbImageDto, TmdbImagesResponse, TmdbKindDto, TmdbSearchResponse, TmdbSeasonDto, TmdbStatus } from '@contracts/admin';
import { CloudDownload, Search, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Modal, Notice, Spinner, inputCls } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { AdminApiError, get, post } from '../services/api';

const LANGS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'Todos' }, { value: 'es', label: 'Español' }, { value: 'en', label: 'Inglés' }, { value: 'ja', label: 'Japonés' }, { value: 'null', label: 'Sin texto' },
];
const KIND_LABEL: Record<TmdbKindDto, string> = { poster: 'Poster (2:3)', backdrop: 'Backdrop (16:9)', logo: 'Logo transparente' };

/** Aviso exigido por los términos de uso de TMDB. El logo oficial (themoviedb.org/about/logos-attribution) se muestra si se coloca en frontend/public/tmdb-logo.svg. */
export function TmdbAttribution() {
  return (
    <p className="mt-4 flex items-center gap-2 border-t border-[#1b2436] pt-3 text-[0.6875rem] text-[#5d6b85]">
      <img src="/tmdb-logo.svg" alt="TMDB" className="h-3 w-auto" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      Este producto usa la API de TMDB pero no está avalado ni certificado por TMDB. Imágenes y metadatos © sus respectivos titulares.
    </p>
  );
}

interface Pending { img: TmdbImageDto; season?: number }

/** Busca, compara y descarga carátulas de TMDB. El navegador solo habla con NovaPlay: las miniaturas las sirve el servidor. */
export default function TmdbPanel({ id, detail, onChanged }: { id: string; detail: ArtworkDetail; onChanged: () => void }) {
  const status = usePoll<TmdbStatus>('/artwork/tmdb/status');
  const [lang, setLang] = useState('all');
  const [q, setQ] = useState('');
  const [year, setYear] = useState('');
  const [type, setType] = useState<'auto' | 'tv' | 'movie'>('auto');
  const [search, setSearch] = useState<TmdbSearchResponse | null>(null);
  const [images, setImages] = useState<TmdbImagesResponse | null>(null);
  const [seasons, setSeasons] = useState<TmdbSeasonDto[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'blue' | 'red' | 'yellow'; text: string } | null>(null);

  const match = search?.current ?? images?.match ?? null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const doSearch = () => run(async () => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (year.trim()) p.set('year', year.trim());
    if (type !== 'auto') p.set('type', type);
    const r = await get<TmdbSearchResponse>(`/artwork/${id}/tmdb/search?${p}`);
    setSearch(r);
    if (r.current) await loadImages();
    else if (r.verdict === 'confident') setMsg({ tone: 'blue', text: 'Hay una coincidencia clara; confírmala para ver sus imágenes (nunca se elige sola).' });
    else setMsg({ tone: 'yellow', text: r.results.length ? 'Coincidencia ambigua: elige la correcta de la lista.' : 'TMDB no devolvió resultados. Prueba con otro título (japonés o inglés) o cambia el tipo.' });
  });

  const loadImages = async () => {
    setImages(await get<TmdbImagesResponse>(`/artwork/${id}/tmdb/images`));
    setSeasons((await get<{ seasons: TmdbSeasonDto[] }>(`/artwork/${id}/tmdb/seasons`)).seasons);
  };

  const confirmMatch = (tmdbId: number, mediaType: 'tv' | 'movie') => run(async () => {
    const r = await post<{ match: NonNullable<TmdbSearchResponse['current']> }>(`/artwork/${id}/tmdb/match`, { confirm: true, tmdbId, mediaType });
    setSearch((s) => (s ? { ...s, current: r.match } : s));
    await loadImages();
    setMsg({ tone: 'blue', text: `Coincidencia guardada: ${r.match.title}${r.match.year ? ` (${r.match.year})` : ''}. No se volverá a buscar.` });
  });

  const apply = () => run(async () => {
    if (!pending) return;
    const { img, season } = pending;
    try {
      await post(`/artwork/${id}/tmdb/apply`, { confirm: true, kind: img.kind, filePath: img.filePath, language: img.language, force, ...(season !== undefined ? { season } : {}) });
    } catch (e) {
      if (e instanceof AdminApiError && e.code === 'ARTWORK_PROTECTED') {
        setMsg({ tone: 'yellow', text: `${e.message} Marca «Reemplazar aunque esté protegida» y vuelve a intentarlo.` });
        return;
      }
      throw e;
    }
    setPending(null);
    setForce(false);
    setMsg({ tone: 'blue', text: 'Imagen descargada y guardada en data/. La anterior queda en el historial.' });
    onChanged();
    await loadImages().catch(() => undefined);
  });

  const release = (kind: TmdbKindDto) => run(async () => {
    await post(`/artwork/${id}/tmdb/release`, { confirm: true, kind });
    setMsg({ tone: 'blue', text: 'Imagen de TMDB retirada (se conserva en el historial).' });
    onChanged();
  });

  const current = (k: TmdbKindDto) => (k === 'poster' ? detail.poster : k === 'backdrop' ? detail.backdrop : null);
  const list = (arr: TmdbImageDto[]) => arr.filter((i) => lang === 'all' || (i.language ?? 'null') === lang);

  if (!status.data) return null;
  if (!status.data.configured)
    return (
      <Card title="Imágenes en línea · TMDB" subtitle="Proveedor no configurado">
        <Notice tone="yellow">Define la variable de entorno <code>TMDB_READ_ACCESS_TOKEN</code> en el servidor (ver .env.example) y reinícialo. El token nunca llega al navegador; mientras tanto NovaPlay sigue usando sus carátulas locales y generadas.</Notice>
        <TmdbAttribution />
      </Card>
    );

  const grid = (kind: TmdbKindDto, items: TmdbImageDto[]) => (
    <div key={kind}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h4 className="text-[0.8125rem] font-semibold text-[#dbe3f1]">{KIND_LABEL[kind]}</h4>
        <span className="text-[0.6875rem] text-[#7d8aa3]">{list(items).length} de {items.length}</span>
        {(kind === 'logo' ? detail.logo.origin === 'tmdb' : current(kind)?.origin === 'tmdb') && <Button onClick={() => void release(kind)} disabled={busy}><Undo2 className="h-3.5 w-3.5" /> Quitar TMDB</Button>}
      </div>
      {list(items).length === 0 ? <Empty>Sin imágenes válidas para este filtro.</Empty> : (
        <div className={`grid gap-3 ${kind === 'backdrop' ? 'grid-cols-2 xl:grid-cols-3' : kind === 'logo' ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4' : 'grid-cols-3 sm:grid-cols-4 xl:grid-cols-6'}`}>
          {list(items).slice(0, 18).map((i) => (
            <button key={i.filePath} type="button" onClick={() => { setForce(false); setPending({ img: i }); }} className="group text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a78bfa]" aria-label={`${KIND_LABEL[kind]} ${i.width}×${i.height}`}>
              <img src={i.previewUrl} alt="" loading="lazy" className={`w-full rounded border border-[#1b2436] group-hover:border-[#a78bfa] ${kind === 'poster' ? 'aspect-[2/3] object-cover' : kind === 'backdrop' ? 'aspect-video object-cover' : 'h-20 bg-[#0b111c] object-contain p-2'}`} />
              <div className="mt-1 flex items-center justify-between text-[0.6875rem] text-[#9aa7bd]"><span>{i.width}×{i.height}</span><span>{i.textless ? 'sin texto' : i.language}</span></div>
              <div className="text-[0.625rem] text-[#5d6b85]">★ {i.voteAverage.toFixed(1)} · {i.voteCount} votos</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const cur = pending ? current(pending.img.kind) : null;
  return (
    <Card title="Imágenes en línea · TMDB" subtitle="Busca, compara y descarga: las imágenes se guardan en este servidor y la app no necesita Internet para mostrarlas">
      {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[0.6875rem] text-[#7d8aa3]">Título a buscar<input className={`${inputCls} mt-0.5 block w-56`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={detail.name} onKeyDown={(e) => e.key === 'Enter' && void doSearch()} /></label>
        <label className="text-[0.6875rem] text-[#7d8aa3]">Año<input className={`${inputCls} mt-0.5 block w-20`} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" /></label>
        <label className="text-[0.6875rem] text-[#7d8aa3]">Tipo<select className={`${inputCls} mt-0.5 block`} value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="auto">Automático</option><option value="tv">Serie</option><option value="movie">Película</option></select></label>
        <Button variant="primary" onClick={() => void doSearch()} disabled={busy}>{busy ? <Spinner /> : <Search className="h-3.5 w-3.5" />} Buscar en TMDB</Button>
        <label className="text-[0.6875rem] text-[#7d8aa3]">Idioma de las imágenes<select className={`${inputCls} mt-0.5 block`} value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select></label>
      </div>

      {match && <p className="mt-3 text-[0.75rem] text-[#9aa7bd]">Coincidencia guardada: <span className="text-[#dbe3f1]">{match.title}{match.year ? ` (${match.year})` : ''}</span> · TMDB #{match.tmdbId} · {match.mediaType === 'tv' ? 'serie' : 'película'} · {match.by === 'manual' ? 'elegida por ti' : 'automática'}</p>}

      {search && search.results.length > 0 && (
        <ul className="mt-3 grid gap-2 md:grid-cols-2" aria-label="Resultados de TMDB">
          {search.results.slice(0, 8).map((h) => (
            <li key={h.id} className={`flex gap-3 rounded-md border p-2 ${search.current?.tmdbId === h.id ? 'border-[#a78bfa] bg-[#a78bfa]/10' : 'border-[#1b2436] bg-[#0b111c]'}`}>
              {h.posterPath ? <img src={`/api/admin/artwork/${id}/tmdb/preview?kind=poster&path=${encodeURIComponent(h.posterPath)}`} alt="" loading="lazy" className="h-24 w-16 shrink-0 rounded object-cover" /> : <span className="h-24 w-16 shrink-0 rounded bg-white/5" />}
              <div className="min-w-0 flex-1 text-[0.75rem]">
                <div className="truncate font-semibold text-[#dbe3f1]">{h.title}{h.year ? ` (${h.year})` : ''}</div>
                {h.originalTitle !== h.title && <div className="truncate text-[#7d8aa3]">{h.originalTitle}</div>}
                <div className="mt-0.5 flex flex-wrap gap-1"><Badge tone={h.score >= 80 ? 'green' : h.score >= 50 ? 'yellow' : 'gray'}>{Math.round(h.score)} pts</Badge><span className="text-[0.625rem] text-[#5d6b85]">{h.reasons.join(' · ')}</span></div>
                <p className="mt-1 line-clamp-2 text-[0.6875rem] text-[#7d8aa3]">{h.overview || 'Sin sinopsis.'}</p>
                <Button className="mt-1.5" onClick={() => void confirmMatch(h.id, search.mediaType)} disabled={busy || search.current?.tmdbId === h.id}>{search.current?.tmdbId === h.id ? 'Coincidencia actual' : 'Usar esta coincidencia'}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {images && (
        <div className="mt-5 space-y-5">
          {grid('poster', images.posters)}
          {grid('backdrop', images.backdrops)}
          {grid('logo', images.logos)}
          {seasons.length > 0 && (
            <div>
              <h4 className="mb-2 text-[0.8125rem] font-semibold text-[#dbe3f1]">Posters de temporada</h4>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 xl:grid-cols-8">
                {seasons.map((s) => (
                  <button key={s.season} type="button" onClick={() => { setForce(false); setPending({ season: s.season, img: { kind: 'poster', filePath: s.filePath, width: 0, height: 0, language: null, voteAverage: 0, voteCount: 0, previewUrl: s.previewUrl, textless: false } }); }} className="text-left">
                    <img src={s.previewUrl} alt="" loading="lazy" className="aspect-[2/3] w-full rounded border border-[#1b2436] object-cover hover:border-[#a78bfa]" />
                    <div className="mt-1 text-[0.6875rem] text-[#9aa7bd]">Temporada {s.season} {s.current && <Badge tone="purple">TMDB</Badge>}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <TmdbAttribution />
      {pending && (
        <Modal wide title={pending.season !== undefined ? `Poster de la temporada ${pending.season}` : `Aplicar ${KIND_LABEL[pending.img.kind].toLowerCase()}`} onClose={() => setPending(null)}
          footer={<><Button onClick={() => setPending(null)}>Cancelar</Button><Button variant="primary" onClick={() => void apply()} disabled={busy}>{busy ? <Spinner /> : <CloudDownload className="h-3.5 w-3.5" />} Descargar y aplicar</Button></>}>
          <div className="grid grid-cols-2 gap-4">
            <figure>
              <figcaption className="mb-1 text-[0.75rem] text-[#7d8aa3]">Actual {cur ? `· ${cur.origin === 'none' ? 'sin imagen' : cur.origin}` : ''}</figcaption>
              {pending.season === undefined && pending.img.kind === 'logo' ? (detail.logo.url ? <img src={detail.logo.url} alt="Logo actual" className="h-24 w-full rounded bg-[#0b111c] object-contain p-2" /> : <Empty>Sin logo</Empty>) : cur?.url && pending.season === undefined ? <img src={cur.url} alt="Actual" className={`w-full rounded object-cover ${pending.img.kind === 'poster' ? 'aspect-[2/3]' : 'aspect-video'}`} /> : <Empty>{pending.season !== undefined ? 'Se usa el poster de la serie' : 'Sin imagen'}</Empty>}
              {cur && <div className="mt-1 text-[0.6875rem] text-[#7d8aa3]">{cur.width}×{cur.height}</div>}
            </figure>
            <figure>
              <figcaption className="mb-1 text-[0.75rem] text-[#7d8aa3]">Candidata de TMDB</figcaption>
              <img src={pending.img.previewUrl} alt="Candidata" className={`w-full rounded ${pending.img.kind === 'logo' ? 'h-24 bg-[#0b111c] object-contain p-2' : pending.img.kind === 'poster' ? 'aspect-[2/3] object-cover' : 'aspect-video object-cover'}`} />
              {pending.img.width > 0 && <div className="mt-1 text-[0.6875rem] text-[#7d8aa3]">{pending.img.width}×{pending.img.height} · {pending.img.textless ? 'sin texto' : pending.img.language}</div>}
            </figure>
          </div>
          <p className="text-[#7d8aa3]">Se descargará la imagen original, se validará (formato, proporción, resolución) y se guardará en este servidor. La actual pasa al historial y puedes restaurarla.</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Reemplazar aunque esté bloqueada o aprobada manualmente</label>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        </Modal>
      )}
    </Card>
  );
}

