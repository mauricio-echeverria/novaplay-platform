import { describe, expect, it } from 'vitest';
import { parseUserAgent } from '../src/sessions/userAgent.js';

const CHROMECAST_HD = 'Mozilla/5.0 (Linux; Android 14; Chromecast HD Build/UTTA.260813.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.8154.58 Mobile Safari/537.36';

describe('clasificación del User-Agent', () => {
  it('APK NovaPlay TV (sufijo NovaPlayTV/x) es TV con navegador «NovaPlay TV»', () => {
    expect(parseUserAgent(CHROMECAST_HD + ' NovaPlayTV/1.0.0')).toEqual({ type: 'tv', browser: 'NovaPlay TV', os: 'Android' });
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile Safari/537.36 NovaPlayTV/1.0.0').type).toBe('tv');
  });
  it('Chromecast con Google TV (WebView, UA con «Mobile») es TV y no móvil', () => {
    expect(parseUserAgent(CHROMECAST_HD)).toEqual({ type: 'tv', browser: 'Chrome', os: 'Android' });
  });
  it('variantes de Google TV / Android TV / Chromecast 4K', () => {
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 12; Chromecast Build/STTL.240102.001) Chrome/120 Safari/537.36').type).toBe('tv');
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 11; Google TV Streamer) Chrome/130 Safari/537.36').type).toBe('tv');
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 10; BRAVIA 4K UR2 Build/QTG3) Chrome/110 Safari/537.36').type).toBe('tv');
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7233) Chrome/92 Mobile Safari/537.36').type).toBe('tv');
  });
  it('no cambia otros dispositivos Android ni el resto', () => {
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36').type).toBe('mobile');
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 13; SM-T870) AppleWebKit/537.36 Chrome/130 Safari/537.36').type).toBe('tablet');
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36').type).toBe('mobile');
    expect(parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1').type).toBe('mobile');
    expect(parseUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36').type).toBe('desktop');
    expect(parseUserAgent('Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 Chrome/76 TV Safari/537.36').type).toBe('tv');
    expect(parseUserAgent(undefined).type).toBe('unknown');
  });
});
