import { useEffect, useMemo, useRef, useState } from 'react';
import { TONE_HEX, type Tone } from '../components/ui';

export interface Series {
  name: string;
  tone: Tone;
  /** x en segundos epoch; y null = sin dato (se muestra hueco, jamás se interpola). */
  points: Array<{ t: number; v: number | null }>;
  area?: boolean;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(200, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};

/** Gráfico de líneas SVG. Corta la línea donde faltan datos (> 2,5 × el tamaño del cubo) para mostrar los huecos. */
export function LineChart({
  series, from, to, bucketSeconds, format, yMax, height = 180, unit,
}: {
  series: Series[]; from: number; to: number; bucketSeconds: number; format: (v: number) => string; yMax?: number; height?: number; unit?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 46, r: 8, t: 8, b: 20 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = useMemo(() => yMax ?? niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.v ?? 0))) * 1.08), [series, yMax]);
  const span = Math.max(1, to - from);
  const x = (t: number) => pad.l + ((t - from) / span) * iw;
  const y = (v: number) => pad.t + ih - (Math.min(v, max) / max) * ih;
  const gap = bucketSeconds * 2.5;

  const paths = series.map((s) => {
    const segs: Array<Array<{ t: number; v: number }>> = [];
    let cur: Array<{ t: number; v: number }> = [];
    let last = -Infinity;
    for (const p of s.points) {
      if (p.v === null || p.t < from) {
        if (cur.length) segs.push(cur);
        cur = [];
        continue;
      }
      if (p.t - last > gap && cur.length) {
        segs.push(cur);
        cur = [];
      }
      cur.push({ t: p.t, v: p.v });
      last = p.t;
    }
    if (cur.length) segs.push(cur);
    return segs;
  });

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const xTicks = Array.from({ length: 5 }, (_, i) => from + (span * i) / 4);
  const fmtX = (t: number) => {
    const d = new Date(t * 1000);
    return span > 2 * 86400 ? d.toLocaleDateString('es', { day: 'numeric', month: 'short' }) : d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false });
  };

  const nearest = useMemo(() => {
    if (hover === null) return null;
    const t = from + ((hover - pad.l) / iw) * span;
    let best: number | null = null;
    let bd = Infinity;
    for (const s of series) for (const p of s.points) if (p.v !== null) {
      const d = Math.abs(p.t - t);
      if (d < bd) {
        bd = d;
        best = p.t;
      }
    }
    return best !== null && bd <= gap ? best : null;
  }, [hover, series, from, span, iw, gap]);

  const empty = series.every((s) => s.points.every((p) => p.v === null));
  return (
    <div ref={ref} className="relative w-full select-none">
      <svg width={width} height={height} role="img" aria-label={series.map((s) => s.name).join(', ')} onMouseLeave={() => setHover(null)} onMouseMove={(e) => setHover(e.nativeEvent.offsetX)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} stroke="#1b2436" />
            <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#7d8aa3">{format(v)}{unit ?? ''}</text>
          </g>
        ))}
        {xTicks.map((t, i) => (
          <text key={i} x={x(t)} y={height - 5} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'} fontSize="10" fill="#7d8aa3">{fmtX(t)}</text>
        ))}
        {series.map((s, si) =>
          paths[si]!.map((seg, k) => {
            const d = seg.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
            return (
              <g key={`${s.name}${k}`}>
                {s.area && seg.length > 1 && <path d={`${d}L${x(seg[seg.length - 1]!.t).toFixed(1)},${y(0)}L${x(seg[0]!.t).toFixed(1)},${y(0)}Z`} fill={TONE_HEX[s.tone]} opacity="0.12" />}
                <path d={d} fill="none" stroke={TONE_HEX[s.tone]} strokeWidth="1.6" strokeLinejoin="round" />
                {seg.length === 1 && <circle cx={x(seg[0]!.t)} cy={y(seg[0]!.v)} r="2" fill={TONE_HEX[s.tone]} />}
              </g>
            );
          }),
        )}
        {nearest !== null && <line x1={x(nearest)} x2={x(nearest)} y1={pad.t} y2={pad.t + ih} stroke="#8b97ad" strokeDasharray="3 3" />}
      </svg>
      {empty && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[0.8125rem] text-[#7d8aa3]">Sin datos en este intervalo</div>}
      {nearest !== null && (
        <div className="pointer-events-none absolute top-1 rounded border border-[#27334b] bg-[#0b111c]/95 px-2 py-1 text-[0.6875rem] shadow-lg" style={{ left: Math.min(width - 150, Math.max(pad.l, x(nearest) + 8)) }}>
          <div className="mb-0.5 text-[#7d8aa3]">{new Date(nearest * 1000).toLocaleString('es', { hour12: false, dateStyle: 'short', timeStyle: 'medium' })}</div>
          {series.map((s) => {
            const p = s.points.find((q) => q.t === nearest);
            return (
              <div key={s.name} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: TONE_HEX[s.tone] }} />
                <span className="text-[#9aa7bd]">{s.name}</span>
                <span className="ml-auto pl-3 tabular-nums text-white">{p && p.v !== null ? format(p.v) + (unit ?? '') : 'N/D'}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Legend({ series }: { series: Array<{ name: string; tone: Tone }> }) {
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.75rem] text-[#9aa7bd]">
      {series.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: TONE_HEX[s.tone] }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

export function Sparkline({ values, tone = 'blue', height = 28, max }: { values: Array<number | null>; tone?: Tone; height?: number; max?: number }) {
  const w = 120;
  const vs = values.filter((v): v is number => v !== null);
  if (vs.length < 2) return <div style={{ height }} className="text-[0.6875rem] text-[#5d6b85]">recopilando…</div>;
  const m = max ?? Math.max(1, ...vs);
  const step = w / (values.length - 1);
  const d = values.map((v, i) => (v === null ? null : `${i * step},${height - 2 - (Math.min(v, m) / m) * (height - 4)}`));
  const segs: string[] = [];
  let cur: string[] = [];
  for (const p of d) {
    if (p === null) {
      if (cur.length) segs.push(cur.join('L'));
      cur = [];
    } else cur.push(p);
  }
  if (cur.length) segs.push(cur.join('L'));
  return (
    <svg width="100%" height={height} viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden>
      {segs.map((s, i) => <path key={i} d={`M${s}`} fill="none" stroke={TONE_HEX[tone]} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

export function BarChart({ data, format, tone = 'blue', height = 150, labelEvery = 1 }: { data: Array<{ label: string; value: number }>; format: (v: number) => string; tone?: Tone; height?: number; labelEvery?: number }) {
  const max = Math.max(0.0001, ...data.map((d) => d.value));
  return (
    <div className="flex w-full items-end gap-[3px]" style={{ height: height + 18 }} role="img" aria-label="Gráfico de barras">
      {data.map((d, i) => (
        <div key={i} className="group relative flex min-w-0 flex-1 flex-col items-center justify-end" style={{ height: height + 18 }}>
          <div className="w-full rounded-sm transition-opacity group-hover:opacity-80" style={{ height: Math.max(d.value > 0 ? 2 : 0, (d.value / max) * height), background: TONE_HEX[tone] }} />
          <div className="mt-1 h-3 w-full truncate text-center text-[0.5625rem] text-[#7d8aa3]">{i % labelEvery === 0 ? d.label : ''}</div>
          <div className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded border border-[#27334b] bg-[#0b111c] px-1.5 py-0.5 text-[0.6875rem] text-white group-hover:block">{d.label}: {format(d.value)}</div>
        </div>
      ))}
    </div>
  );
}

export function HBar({ items, format, tone = 'blue' }: { items: Array<{ label: string; value: number; sub?: string }>; format: (v: number) => string; tone?: Tone }) {
  const max = Math.max(0.0001, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.label}>
          <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
            <span className="truncate text-[#dbe3f1]">{i.label}</span>
            <span className="shrink-0 tabular-nums text-[#9aa7bd]">{format(i.value)}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-white/[0.06]"><div className="h-full rounded" style={{ width: `${(i.value / max) * 100}%`, background: TONE_HEX[tone] }} /></div>
          {i.sub && <div className="mt-0.5 text-[0.6875rem] text-[#7d8aa3]">{i.sub}</div>}
        </li>
      ))}
    </ul>
  );
}
