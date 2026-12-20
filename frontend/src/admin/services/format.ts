const U = ['B', 'KB', 'MB', 'GB', 'TB'];
export function bytes(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/D';
  let v = Math.abs(n);
  let i = 0;
  while (v >= 1024 && i < U.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(digits)} ${U[i]}`;
}
export const bitsPerSec = (bps: number | null | undefined): string => {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return 'N/D';
  const b = bps * 8;
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} Gbps`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1)} Mbps`;
  if (b >= 1e3) return `${Math.round(b / 1e3)} kbps`;
  return `${Math.round(b)} bps`;
};
const bytesPerSec = (n: number | null | undefined) => (n === null || n === undefined ? 'N/D' : `${bytes(n)}/s`);
export const pct = (n: number | null | undefined, d = 0) => (n === null || n === undefined || !Number.isFinite(n) ? 'N/D' : `${n.toFixed(d)}%`);
export function duration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) return 'N/D';
  const s = Math.max(0, Math.round(totalSeconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${s} s`;
}
export function clock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '—';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return 'ahora';
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
}
export const dateTime = (ts: number | null | undefined) => (ts ? new Date(ts).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const timeOnly = (ts: number) => new Date(ts).toLocaleTimeString('es', { hour12: false });
export const num = (n: number | null | undefined, d = 0) => (n === null || n === undefined || !Number.isFinite(n) ? 'N/D' : n.toLocaleString('es', { maximumFractionDigits: d, minimumFractionDigits: d }));
export const epCode = (season: number, number: number) => (season === 0 ? `Especial ${number}` : `T${season} · E${number}`);
