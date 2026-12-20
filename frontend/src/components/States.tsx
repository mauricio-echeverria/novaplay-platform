import { motion } from 'framer-motion';
import { House, RotateCw, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { LogoMark } from './Logo';

/** Esqueletos con la forma real de cada pantalla (evitan saltos de diseño al cargar). */
export function HomeSkeleton() {
  return (
    <main aria-busy="true" aria-label="Cargando">
      <div className="skeleton h-[min(76vh,40rem)] md:h-[min(88vh,64rem)]">
        <div className="absolute bottom-[14%] left-page w-[min(36rem,80vw)] space-y-4">
          <div className="h-3 w-32 rounded bg-white/10" />
          <div className="h-16 w-4/5 rounded bg-white/10" />
          <div className="h-4 w-1/2 rounded bg-white/10" />
          <div className="flex gap-3 pt-2"><div className="h-12 w-40 rounded-pill bg-white/10" /><div className="h-12 w-12 rounded-pill bg-white/10" /></div>
        </div>
      </div>
      <PosterRowSkeleton />
    </main>
  );
}

function PosterRowSkeleton() {
  return (
    <div className="flex gap-4 overflow-hidden px-page pt-8">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="skeleton aspect-[2/3] w-[10.5rem] shrink-0 rounded-card" />
      ))}
    </div>
  );
}

export function GridSkeleton() {
  return (
    <main className="px-page pt-28" aria-busy="true" aria-label="Cargando">
      <div className="skeleton h-12 w-56 rounded" />
      <div className="mt-10 grid gap-x-5 gap-y-8 [grid-template-columns:repeat(auto-fill,minmax(9rem,1fr))]">
        {Array.from({ length: 12 }).map((_, i) => <div key={i} className="skeleton aspect-[2/3] rounded-card" />)}
      </div>
    </main>
  );
}

export function DetailSkeleton() {
  return (
    <main aria-busy="true" aria-label="Cargando">
      <div className="skeleton h-[min(72vh,50rem)]" />
      <div className="space-y-3 px-page pt-8">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex gap-4"><div className="skeleton aspect-video w-48 rounded-card" /><div className="flex-1 space-y-2 pt-3"><div className="skeleton h-4 w-1/3 rounded" /><div className="skeleton h-3 w-1/5 rounded" /></div></div>
        ))}
      </div>
    </main>
  );
}

/** Estado vacío reutilizable: icono, título, explicación y una acción opcional. */
export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mx-auto flex max-w-[34rem] flex-col items-center py-[10vh] text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/[0.06]">
        <Icon className="h-7 w-7 text-ink-300" />
      </span>
      <h2 className="mt-5 text-title font-bold">{title}</h2>
      {children && <div className="mt-2 text-body text-ink-300">{children}</div>}
      {action && <div className="mt-6">{action}</div>}
    </motion.div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const home = useLocation().pathname === '/';
  return (
    <main className="flex min-h-[80vh] flex-col items-center justify-center px-page text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-danger/10">
        <TriangleAlert className="h-7 w-7 text-danger" />
      </span>
      <h1 className="mt-5 text-title font-bold">Algo salió mal</h1>
      <p className="mt-2 max-w-md text-body text-ink-300">{message}</p>
      {/* Siempre hay al menos una acción enfocable: con mando nunca se queda el foco "en el vacío". */}
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        {onRetry && (
          <button type="button" data-focusable data-autofocus onClick={onRetry} className="btn btn-primary press">
            <RotateCw /> Reintentar
          </button>
        )}
        {!home && (
          <Link to="/" data-focusable {...(onRetry ? {} : { 'data-autofocus': true })} className={`btn press ${onRetry ? 'btn-secondary' : 'btn-primary'}`}>
            <House /> Ir al inicio
          </Link>
        )}
      </div>
    </main>
  );
}

export function LibraryFooter({ seriesCount, episodeCount, pending = 0 }: { seriesCount: number; episodeCount: number; pending?: number }) {
  return (
    <footer className="mt-8 flex items-center gap-3 px-page pb-10 pt-6 text-caption text-ink-400">
      <LogoMark className="h-5 w-5 text-ink-500" variant="mono" />
      <span>
        {seriesCount} {seriesCount === 1 ? 'serie' : 'series'} · {episodeCount} {episodeCount === 1 ? 'episodio' : 'episodios'} en tu biblioteca
        {pending > 0 && ` · preparando miniaturas (${pending})`}
      </span>
    </footer>
  );
}
