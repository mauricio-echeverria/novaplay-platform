import { describe, expect, it } from 'vitest';
import { ambientFromPixels } from '../src/lib/ambient';
import { detectTv } from '../src/lib/device';
import { INTERACTION_PAUSE_MS, nextIndex, pickFeatured, shouldRotate } from '../src/lib/rotation';
import { dominantResolution, orderSeasons, resolutionLabel, seasonSummary, summaryParts } from '../src/lib/seriesMeta';
import { findNextRect, type Dir } from '../src/lib/spatialNav';

describe('rotación del destacado', () => {
  const base = { count: 3, hovered: false, hidden: false, reducedMotion: false, lastInteraction: 0, now: 1_000_000 };
  it('rota en reposo', () => expect(shouldRotate(base)).toBe(true));
  it('no rota con una sola serie, hover, pestaña oculta o movimiento reducido', () => {
    expect(shouldRotate({ ...base, count: 1 })).toBe(false);
    expect(shouldRotate({ ...base, hovered: true })).toBe(false);
    expect(shouldRotate({ ...base, hidden: true })).toBe(false);
    expect(shouldRotate({ ...base, reducedMotion: true })).toBe(false);
  });
  it('se pausa tras una interacción reciente (mando/teclado) y se reanuda después', () => {
    expect(shouldRotate({ ...base, lastInteraction: base.now - 1000 })).toBe(false);
    expect(shouldRotate({ ...base, lastInteraction: base.now - INTERACTION_PAUSE_MS })).toBe(true);
  });
  it('nextIndex da la vuelta', () => {
    expect(nextIndex(2, 3)).toBe(0);
    expect(nextIndex(0, 0)).toBe(0);
  });
  it('pickFeatured prioriza series con backdrop real y las más recientes', () => {
    const s = [
      { id: 'a', backdropUrl: null, addedAt: 9 },
      { id: 'b', backdropUrl: '/b', addedAt: 1 },
      { id: 'c', backdropUrl: '/c', addedAt: 5 },
    ];
    expect(pickFeatured(s).map((x) => x.id)).toEqual(['c', 'b']);
    expect(pickFeatured(s, 1).map((x) => x.id)).toEqual(['c']);
    // sin ningún backdrop: usa todas (el hero muestra el póster difuminado)
    expect(pickFeatured([{ id: 'x', backdropUrl: null, addedAt: 1 }]).length).toBe(1);
    expect(pickFeatured([])).toEqual([]);
  });
});

describe('metadatos de serie (solo datos reales)', () => {
  const seasons = [
    { number: 0, episodeCount: 3 },
    { number: 1, episodeCount: 25 },
    { number: 2, episodeCount: 25 },
  ];
  it('separa especiales de temporadas', () => {
    expect(seasonSummary(seasons)).toEqual({ seasons: 2, episodes: 50, specials: 3 });
    expect(summaryParts(seasons)).toEqual(['2 temporadas', '50 episodios', '3 especiales']);
    expect(summaryParts([{ number: 1, episodeCount: 1 }])).toEqual(['1 temporada', '1 episodio']);
    expect(summaryParts([])).toEqual([]);
  });
  it('ordena especiales al final', () => {
    expect(orderSeasons(seasons).map((s) => s.number)).toEqual([1, 2, 0]);
  });
  it('resolución dominante y etiquetas', () => {
    const ep = (height: number | null) => ({ media: height ? ({ height } as never) : null });
    expect(dominantResolution([ep(1080), ep(1080), ep(720), ep(null)])).toBe('1080p');
    expect(dominantResolution([ep(null)])).toBeNull();
    expect(resolutionLabel(2160)).toBe('4K');
    expect(resolutionLabel(480)).toBe('480p');
  });
});

describe('color ambiental', () => {
  it('es estable y oscurecido (máx. 150) a partir de píxeles con color', () => {
    const red = new Uint8ClampedArray([255, 0, 0, 255, 250, 10, 10, 255]);
    const [r, g, b] = ambientFromPixels(red).split(' ').map(Number);
    expect(r).toBe(150);
    expect(g).toBeLessThan(10);
    expect(b).toBeLessThan(10);
  });
  it('sin píxeles devuelve el tono de reserva', () => expect(ambientFromPixels([])).toBe('120 20 30'));
});

describe('detección de TV', () => {
  it.each([
    'Mozilla/5.0 (Linux; Tizen 6.0) AppleWebKit/537.36 SmartTV',
    'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36',
    'Mozilla/5.0 (Linux; Android 11; AFTKA) AppleWebKit/537.36',
    'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K) AppleWebKit/537.36 Android TV',
    'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 CrKey/1.56',
    'Mozilla/5.0 (Linux; Android 14; Chromecast HD Build/UTTA.260813.002; wv) AppleWebKit/537.36 Chrome/159 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/120 Mobile Safari/537.36 NovaPlayTV/1.0.0',
  ])('reconoce %s', (ua) => expect(detectTv(ua)).toBe(true));
  it('no confunde escritorio ni móvil', () => {
    expect(detectTv('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15')).toBe(false);
    expect(detectTv('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile')).toBe(false);
  });
});

describe('navegación espacial', () => {
  const box = (left: number, top: number, w = 100, h = 150) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h });
  // Fila de 3 tarjetas + fila inferior de 2
  const items = {
    a: box(0, 0), b: box(120, 0), c: box(240, 0),
    d: box(0, 300), e: box(240, 300),
  };
  const cands = Object.entries(items).map(([el, rect]) => ({ el, rect }));
  const next = (from: keyof typeof items, dir: Dir) => findNextRect(items[from], dir, cands.filter((c) => c.el !== from));
  it('se mueve dentro de la fila', () => {
    expect(next('a', 'right')).toBe('b');
    expect(next('c', 'left')).toBe('b');
    expect(next('c', 'right')).toBeNull(); // sin envolver: el foco nunca se pierde
  });
  it('baja a la fila siguiente eligiendo la columna más cercana', () => {
    expect(next('c', 'down')).toBe('e');
    expect(next('a', 'down')).toBe('d');
    expect(next('e', 'up')).toBe('c');
    expect(next('d', 'down')).toBeNull();
  });
});

describe('títulos de episodio', () => {
  it('detecta títulos genéricos que solo repiten el número', async () => {
    const { hasRealTitle } = await import('../src/lib/seriesMeta');
    expect(hasRealTitle('Episodio 2', 2)).toBe(false);
    expect(hasRealTitle('Episode 02', 2)).toBe(false);
    expect(hasRealTitle('3', 3)).toBe(false);
    expect(hasRealTitle('Episodio 2', 5)).toBe(true);
    expect(hasRealTitle('El fin del mundo', 1)).toBe(true);
    expect(hasRealTitle('', 1)).toBe(false);
  });
});

describe('navegación espacial con elementos de distinto tamaño', () => {
  it('↓ desde un botón elige la pestaña de debajo antes que una tarjeta ancha más lejana', () => {
    const btn = { left: 400, top: 740, width: 270, height: 60, right: 670, bottom: 800 };
    const cands = [
      { el: 'tab-1', rect: { left: 77, top: 975, width: 225, height: 55, right: 302, bottom: 1030 } },
      { el: 'tab-2', rect: { left: 312, top: 975, width: 230, height: 55, right: 542, bottom: 1030 } },
      { el: 'episodio', rect: { left: 77, top: 1075, width: 860, height: 140, right: 937, bottom: 1215 } },
    ];
    expect(findNextRect(btn, 'down', cands)).toBe('tab-2');
  });
});

describe('ficha y búsqueda con metadatos', () => {
  it('seriesFacts muestra solo lo que existe', async () => {
    const { seriesFacts } = await import('../src/lib/seriesMeta');
    expect(seriesFacts({})).toEqual([]);
    const f = seriesFacts({ studio: 'Xebec', language: 'ja', status: 'finished', contentRating: 'R-17+' });
    expect(f.map((x) => x.label)).toEqual(['Estudio', 'Idioma original', 'Estado', 'Clasificación']);
    expect(f.find((x) => x.label === 'Idioma original')?.value).toMatch(/^Japon/);
    expect(f.find((x) => x.label === 'Estado')?.value).toBe('Finalizada');
    expect(seriesFacts({ status: 'ongoing' })[0]?.value).toBe('En emisión');
  });
  it('el buscador encuentra por título original, alternativo y género, sin acentos', async () => {
    const { searchHaystack } = await import('../src/lib/seriesMeta');
    const { normalizeText } = await import('../src/lib/format');
    const h = searchHaystack({ name: 'Evangelion', genres: ['Ciencia ficción'], originalTitle: '新世紀エヴァンゲリオン', alternativeTitles: ['Neon Genesis Evangelion'] });
    for (const q of ['neon genesis', 'evangelion', 'ciencia ficcion', '新世紀']) expect(h.includes(normalizeText(q))).toBe(true);
    expect(h.includes('zoids')).toBe(false);
  });
});
