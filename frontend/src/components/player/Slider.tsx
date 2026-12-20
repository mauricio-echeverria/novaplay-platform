import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface Props {
  value: number; // 0..1
  buffered?: number; // 0..1
  label: string;
  valueText: string;
  onSeekFraction: (fraction: number) => void;
  onStep: (direction: 1 | -1) => void;
}

/** Barra de progreso accesible: arrastre con puntero/táctil y ←/→ con teclado o mando. */
export function Slider({ value, buffered = 0, label, valueText, onSeekFraction, onStep }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const fromPointer = (e: PointerEvent) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    onSeekFraction(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation(); // que no lo interprete el reproductor ni la navegación espacial
      onStep(e.key === 'ArrowRight' ? 1 : -1);
    }
  };

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      data-focusable
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={valueText}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        fromPointer(e);
      }}
      onPointerMove={(e) => dragging.current && fromPointer(e)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      className="group relative flex h-8 w-full outline-none cursor-pointer items-center rounded-full"
      style={{ touchAction: 'none' }}
    >
      <div className="relative h-[0.3rem] w-full overflow-hidden rounded-full bg-white/20 transition-[height] duration-fast group-hover:h-[0.45rem] group-focus:h-[0.45rem]">
        <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${buffered * 100}%` }} />
        <div className="absolute inset-y-0 left-0 bg-flix" style={{ width: `${value * 100}%` }} />
      </div>
      <div
        className="absolute h-[0.95rem] w-[0.95rem] -translate-x-1/2 scale-0 rounded-full bg-white shadow-card transition-transform duration-fast group-hover:scale-100 group-focus:scale-125"
        style={{ left: `${value * 100}%` }}
      />
    </div>
  );
}
