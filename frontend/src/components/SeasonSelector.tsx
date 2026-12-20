import type { SeasonWithEpisodesDto } from '../types/api';

/**
 * Selector de temporadas en pestañas (píldoras). Navegable con flechas/mando gracias a la navegación espacial;
 * cada pestaña tiene clave de foco estable para restaurar la posición al volver del reproductor.
 */
export function SeasonSelector({
  seasons,
  active,
  onSelect,
}: {
  seasons: SeasonWithEpisodesDto[];
  active: number;
  onSelect: (n: number) => void;
}) {
  return (
    <div data-row className="no-scrollbar -mx-page flex gap-2 overflow-x-auto px-page py-2" role="tablist" aria-label="Temporadas">
      {seasons.map((s) => {
        const on = s.number === active;
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={on}
            data-focusable
            data-focus-key={`season-${s.number}`}
            onClick={() => onSelect(s.number)}
            className={`press flex shrink-0 items-center gap-2 rounded-pill px-5 py-2.5 text-body font-semibold transition-colors duration-fast ${
              on ? 'bg-white text-ink-950' : 'bg-white/[0.07] text-ink-200 hover:bg-white/[0.14] hover:text-white'
            }`}
          >
            {s.number === 0 ? 'Especiales' : s.name}
            <span className={`rounded-pill px-2 text-caption tabular-nums ${on ? 'bg-ink-950/10 text-ink-700' : 'bg-white/10 text-ink-300'}`}>{s.episodeCount}</span>
          </button>
        );
      })}
    </div>
  );
}
