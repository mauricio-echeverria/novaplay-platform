import { apiUrl } from '../lib/api';
import type { SeriesDto } from '../types/api';
import { Img } from './Img';

type ArtSeries = Pick<SeriesDto, 'id' | 'name' | 'posterUrl' | 'backdropUrl'> & Partial<Pick<SeriesDto, 'hasCustomPoster'>>;

// Pares de tonos oscuros; el nombre elige uno de forma estable (respaldo sin imagen).
const PALETTES: Array<[string, string]> = [
  ['#3a0b12', '#0d0d12'], ['#1b1033', '#0d0d12'], ['#0b2433', '#0d0d12'], ['#2d1608', '#0d0d12'],
  ['#12301f', '#0d0d12'], ['#33102a', '#0d0d12'], ['#2a2a12', '#0d0d12'], ['#1a1f3a', '#0d0d12'],
];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Respaldo tipográfico cuando no hay imagen (ni local ni generada) o no carga. */
function Generated({ name, kind }: { name: string; kind: 'poster' | 'backdrop' }) {
  const [from, to] = PALETTES[hash(name) % PALETTES.length]!;
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `linear-gradient(160deg, ${from} 0%, ${to} 80%)` }}>
      {kind === 'poster' && (
        <div className="absolute inset-x-0 bottom-0 p-[9%]">
          <div className="mb-2 h-[0.18rem] w-7 rounded bg-flix" />
          <p className="font-display text-[1.6rem] leading-[1.02] tracking-wide text-white">{name}</p>
        </div>
      )}
    </div>
  );
}

/**
 * Carátula o fondo de una serie (Artwork Service del backend). Sin backdrop, el fondo reutiliza el poster REAL
 * del usuario desenfocado; un poster generado no se amplía como fondo (queda mejor el degradado propio).
 */
export function Artwork({
  series,
  kind,
  eager = false,
  position,
}: {
  series: ArtSeries;
  kind: 'poster' | 'backdrop';
  eager?: boolean;
  position?: string;
}) {
  let url = kind === 'poster' ? series.posterUrl : series.backdropUrl;
  const blurred = kind === 'backdrop' && !url && !!series.hasCustomPoster && !!series.posterUrl;
  if (blurred) url = series.posterUrl;
  return (
    <>
      <Generated name={series.name} kind={kind} />
      <Img
        src={url ? apiUrl(url) : null}
        eager={eager}
        position={position}
        className={blurred ? 'scale-125 blur-2xl !opacity-50' : ''}
      />
    </>
  );
}
