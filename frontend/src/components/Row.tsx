import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, ChevronRight as Arrow } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Carrusel horizontal (MediaCarousel). La navegación por mando desplaza el contenedor al enfocar;
 * `data-row` permite volver al último elemento enfocado de la fila. Las flechas laterales son un extra de ratón.
 */
export function Row({ title, count, seeAll, children }: { title: string; count?: number; seeAll?: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const scrollBy = (dir: 1 | -1) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.85, behavior: 'smooth' });

  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -8% 0px' }}
      transition={{ duration: 0.45 }}
      className="group/row relative mb-[1.5vw] mt-2"
      aria-label={title}
    >
      <div className="flex items-baseline gap-3 px-page">
        <h2 className="section-title">{title}</h2>
        {count !== undefined && <span className="text-caption text-ink-400">{count}</span>}
        {seeAll && (
          <Link to={seeAll} className="ml-auto inline-flex items-center gap-1 text-caption font-semibold text-ink-300 hover:text-white" tabIndex={-1}>
            Ver todo <Arrow className="h-4 w-4" />
          </Link>
        )}
      </div>
      <div className="relative">
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => scrollBy(-1)}
          className="absolute inset-y-4 left-0 z-10 hidden w-page items-center justify-center bg-gradient-to-r from-ink-950/95 to-transparent opacity-0 transition-opacity group-hover/row:opacity-100 md:flex"
        >
          <ChevronLeft className="h-8 w-8" />
        </button>
        <div
          ref={scroller}
          data-row
          className="no-scrollbar flex snap-x gap-[clamp(0.75rem,1.2vw,1.5rem)] overflow-x-auto px-page pb-6 pt-4 [scroll-padding-inline:var(--page-x)]"
        >
          {children}
        </div>
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => scrollBy(1)}
          className="absolute inset-y-4 right-0 z-10 hidden w-page items-center justify-center bg-gradient-to-l from-ink-950/95 to-transparent opacity-0 transition-opacity group-hover/row:opacity-100 md:flex"
        >
          <ChevronRight className="h-8 w-8" />
        </button>
      </div>
    </motion.section>
  );
}
