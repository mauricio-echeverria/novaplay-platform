import { describe, expect, it } from 'vitest';
import { heroDevice, heroLogoWidth } from '../src/lib/heroLogo';

describe('Hero · tamaño del logo', () => {
  it('logo ancho en TV: ~46 % del ancho, limitado por la altura', () => {
    expect(heroLogoWidth(1000, 250, 'tv')).toBe('min(46vw, 96vh)'); // 4:1 → manda el 50 % del ancho
    expect(heroLogoWidth(500, 500, 'tv')).toBe('min(46vw, 24vh)'); // cuadrado → manda la altura (no tapa personajes)
  });
  it('conserva la relación de aspecto y no inventa tamaño sin dimensiones', () => {
    expect(heroLogoWidth(0, 0, 'tv')).toBeUndefined();
    expect(heroLogoWidth(800, 400, 'mobile')).toBe('min(70vw, 28vh)');
  });
  it('clasifica el dispositivo', () => {
    expect(heroDevice(true, 1920)).toBe('tv');
    expect(heroDevice(false, 390)).toBe('mobile');
    expect(heroDevice(false, 1440)).toBe('desktop');
  });
});
