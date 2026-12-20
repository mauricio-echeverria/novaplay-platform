type DeviceType = 'tv' | 'mobile' | 'tablet' | 'desktop' | 'unknown';

export interface ParsedUA {
  type: DeviceType;
  browser: string;
  os: string;
}

/** Análisis básico por patrones del User-Agent (sin huellas digitales ni bibliotecas externas). */
export function parseUserAgent(ua: string | undefined): ParsedUA {
  const s = (ua ?? '').slice(0, 400);
  if (!s) return { type: 'unknown', browser: 'Desconocido', os: 'Desconocido' };
  let type: DeviceType = 'desktop';
  // La APK NovaPlay TV añade `NovaPlayTV/<versión>` al User-Agent del WebView.
  const app = /NovaPlayTV\/(\d+(?:\.\d+){0,2})/.test(s);
  if (app || /SMART-TV|SmartTV|Tizen|Web0S|WebOS|NetCast|BRAVIA|HbbTV|Roku|CrKey|AFT[A-Z]|AppleTV|GoogleTV|Google TV|Chromecast|Android.*\bTV\b|VIDAA|Hisense/i.test(s)) type = 'tv';
  else if (/iPad|Tablet|Android(?!.*Mobile)/i.test(s)) type = 'tablet';
  else if (/iPhone|iPod|Mobile|Android/i.test(s)) type = 'mobile';

  let browser = 'Navegador';
  if (app) browser = 'NovaPlay TV';
  else  if (/Tizen/i.test(s) && /SamsungBrowser|Tizen Browser/i.test(s)) browser = 'Samsung TV Browser';
  else if (/Edg\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/SamsungBrowser/.test(s)) browser = 'Samsung Internet';
  else if (/Firefox\//.test(s)) browser = 'Firefox';
  else if (/Chrome\/|CriOS/.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s)) browser = 'Safari';

  let os = 'Desconocido';
  if (/Tizen/i.test(s)) os = 'Tizen';
  else if (/Web0S|WebOS/i.test(s)) os = 'webOS';
  else if (/Windows/.test(s)) os = 'Windows';
  else if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
  else if (/Android/.test(s)) os = 'Android';
  else if (/Mac OS X|Macintosh/.test(s)) os = 'macOS';
  else if (/CrOS/.test(s)) os = 'ChromeOS';
  else if (/Linux/.test(s)) os = 'Linux';
  return { type, browser, os };
}
