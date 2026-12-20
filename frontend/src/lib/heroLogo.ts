/**
 * Tamaño del logo del destacado según sus dimensiones reales y el dispositivo. Devuelve un ancho CSS que cumple dos límites:
 * ocupa ~46 % del ancho disponible en TV (34 % en escritorio, 70 % en móvil) pero nunca supera una altura máxima, así los
 * logos muy altos o casi cuadrados no tapan a los personajes y los muy anchos no se salen. Conserva la relación de aspecto.
 */
export type HeroDevice = 'tv' | 'desktop' | 'mobile';
const WIDTH_VW: Record<HeroDevice, number> = { tv: 46, desktop: 34, mobile: 70 };
const MAX_H_VH: Record<HeroDevice, number> = { tv: 24, desktop: 20, mobile: 14 };

export function heroLogoWidth(natW: number, natH: number, device: HeroDevice): string | undefined {
  if (!(natW > 0) || !(natH > 0)) return undefined;
  const aspect = natW / natH;
  const byHeight = Math.round(MAX_H_VH[device] * aspect * 10) / 10;
  return `min(${WIDTH_VW[device]}vw, ${byHeight}vh)`;
}

export function heroDevice(isTv: boolean, viewportWidth: number): HeroDevice {
  return isTv ? 'tv' : viewportWidth < 768 ? 'mobile' : 'desktop';
}
