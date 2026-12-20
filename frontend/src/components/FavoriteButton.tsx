import { Check, Plus } from 'lucide-react';
import { toggleFavorite, useFavorites } from '../state/favorites';

export function FavoriteButton({ seriesId, iconOnly = false, focusKey }: { seriesId: string; iconOnly?: boolean; focusKey?: string }) {
  const favs = useFavorites();
  const active = favs.includes(seriesId);
  return (
    <button
      type="button"
      data-focusable
      data-focus-key={focusKey ?? 'favorite'}
      onClick={() => toggleFavorite(seriesId)}
      aria-pressed={active}
      aria-label={active ? 'Quitar de Mi lista' : 'Agregar a Mi lista'}
      title={active ? 'En Mi lista' : 'Agregar a Mi lista'}
      className={`btn btn-secondary press ${iconOnly ? 'btn-icon' : ''}`}
    >
      {active ? <Check className="text-ok" /> : <Plus />}
      {!iconOnly && (active ? 'En Mi lista' : 'Mi lista')}
    </button>
  );
}
