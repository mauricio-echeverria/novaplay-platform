/** Preferencias de reproducción del perfil: solo se aplican a pistas que EXISTEN en el archivo; si no, queda la predeterminada. */
const ALIASES: Record<string, string[]> = {
  jpn: ['jpn', 'ja', 'jp', 'japanese'],
  spa: ['spa', 'es', 'esp', 'spanish', 'castellano'],
  lat: ['lat', 'es-419', 'es-mx', 'latino', 'es-la'],
  eng: ['eng', 'en', 'english'],
};
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().trim();

export function trackMatches(track: { language?: string | null; title?: string | null }, pref: string): boolean {
  const names = ALIASES[pref] ?? [pref];
  const lang = norm(track.language);
  if (names.includes(lang)) return true;
  // Pistas "es" sin región: el título suele distinguir latino de castellano.
  const title = norm(track.title);
  if (pref === 'lat') return lang === 'spa' && /latin|latam|m[eé]x/.test(title);
  if (pref === 'spa') return lang === 'spa' && !/latin|latam|m[eé]x/.test(title) ? true : false;
  return false;
}

export function pickTrack<T extends { language?: string | null; title?: string | null; index: number }>(tracks: T[], pref: string | undefined): T | undefined {
  if (!pref) return undefined;
  const exact = tracks.find((t) => trackMatches(t, pref));
  // Español: si no hay la variante pedida pero sí la otra, sirve la otra (documentado).
  return exact ?? (pref === 'lat' ? tracks.find((t) => trackMatches(t, 'spa')) : pref === 'spa' ? tracks.find((t) => trackMatches(t, 'lat')) : undefined);
}
