import { motion } from 'framer-motion';
import type { ReactNode } from 'react';

/** Transición de entrada de cada pantalla (suave y corta; desactivada con movimiento reducido / TV). */
export function PageShell({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      {children}
    </motion.div>
  );
}

export function GridPage({ title, subtitle, children, actions }: { title: string; subtitle?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <PageShell>
      <main className="min-h-screen px-page pb-16 pt-24 md:pt-32">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <h1 className="font-display text-headline">{title}</h1>
            {subtitle && <p className="mt-2 text-caption text-ink-400">{subtitle}</p>}
          </div>
          {actions && <div className="ml-auto">{actions}</div>}
        </div>
        {children}
      </main>
    </PageShell>
  );
}

export const gridClass =
  'mt-8 grid gap-x-[clamp(0.75rem,1.4vw,1.5rem)] gap-y-8 [grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr))] sm:[grid-template-columns:repeat(auto-fill,minmax(10rem,1fr))] lg:[grid-template-columns:repeat(auto-fill,minmax(11.5rem,1fr))]';
