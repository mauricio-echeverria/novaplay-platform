import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

/** QR real y local (sin servicios externos): SVG con zona de silencio, contraste máximo y corrección de errores M. */
export function QrCode({ value, size = 260, label }: { value: string; size?: number; label: string }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(value);
    q.make();
    const count = q.getModuleCount();
    let path = '';
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (q.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { n: count + 8, d: path };
  }, [value]);
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" className="rounded-card bg-white">
      <path d={d} fill="#000" />
    </svg>
  );
}
