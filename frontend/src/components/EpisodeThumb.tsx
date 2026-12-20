import { apiUrl } from '../lib/api';
import { Img } from './Img';

/** Miniatura 16:9 real del episodio (carga progresiva); sin ella, un marcador neutro con el número. */
export function EpisodeThumb({ url, number }: { url: string | null; number: number }) {
  const placeholder = (
    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-ink-700 to-ink-900">
      <span aria-hidden="true" className="font-display text-[2.6rem] leading-none text-white/20">{number}</span>
    </div>
  );
  return (
    <>
      {placeholder}
      <Img src={url ? apiUrl(url) : null} />
    </>
  );
}
