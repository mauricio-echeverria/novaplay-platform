import { describe, expect, it } from 'vitest';
import { fitTitle } from '../src/media/titleFont.js';
import { sanitizeMetadata } from '../src/library/metadata/local.js';

const opts = { maxSize: 200, minSize: 92, maxLines: 4 };
const W = 1000 - 2 * 70;
describe('títulos largos en carátulas', () => {
  it('un título corto usa tipografía grande y una línea', () => {
    const r = fitTitle('Akikan', W, opts);
    expect(r.lines).toHaveLength(1);
    expect(r.fontSize).toBeGreaterThan(140);
  });
  it('un título largo se divide en líneas y reduce la tipografía sin superar el máximo de líneas', () => {
    const r = fitTitle('C: The Money of Soul and Possibility Control', W, opts);
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.length).toBeLessThanOrEqual(opts.maxLines);
    expect(r.fontSize).toBeGreaterThanOrEqual(opts.minSize);
  });
  it('un título extremo se recorta con elipsis (nunca desborda) y el título corto lo evita', () => {
    const long = 'Tasogare Otome x Amnesia: La Chica del Crepúsculo que Olvidó Todo Sobre el Fantasma de la Escuela Antigua Parte Uno';
    const r = fitTitle(long, W, opts);
    expect(r.lines.length).toBeLessThanOrEqual(opts.maxLines);
    const short = fitTitle('Tasogare Otome x Amnesia', W, opts);
    expect(short.lines.join(' ')).not.toMatch(/…/);
    expect(short.fontSize).toBeGreaterThanOrEqual(r.fontSize);
  });
  it('artworkTitle es un campo opcional y acotado de metadata.json', () => {
    expect(sanitizeMetadata({ title: 'Largo', artworkTitle: 'Corto' }).artworkTitle).toBe('Corto');
    expect(sanitizeMetadata({ artworkTitle: 'x'.repeat(100) }).artworkTitle?.length).toBeLessThanOrEqual(40);
    expect(sanitizeMetadata({ title: 'Largo' }).artworkTitle).toBeUndefined();
  });
});
