/**
 * Detección del tipo de pantalla. Un Smart TV / Google TV recibe la clase `tv` en <html>:
 * margen de seguridad mayor y animaciones más ligeras (sus CPUs son modestas).
 */
const TV_UA = /SMART-?TV|SmartTV|Tizen|Web0S|webOS|NetCast|VIDAA|Hisense|HbbTV|BRAVIA|AFT[A-Z]|Android TV|GoogleTV|CrKey|Roku|AppleTV|Chromecast|Google TV|NovaPlayTV/i;

export function detectTv(ua = navigator.userAgent, coarseLargeScreen = false): boolean {
  return TV_UA.test(ua) || coarseLargeScreen;
}

export function applyDeviceClasses(): boolean {
  const coarseLarge = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1700px) and (hover: none)').matches;
  const tv = detectTv(navigator.userAgent, coarseLarge) || new URLSearchParams(window.location.search).has('tv');
  document.documentElement.classList.toggle('tv', tv);
  return tv;
}

export const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
