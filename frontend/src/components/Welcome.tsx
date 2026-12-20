import { motion } from 'framer-motion';
import { FolderOpen, RefreshCw } from 'lucide-react';
import { useLibrary } from '../state/LibraryContext';
import { LogoMark } from './Logo';

/** Biblioteca vacía: primera impresión de la app, explica exactamente qué hacer (sin contenido inventado). */
export function Welcome() {
  const { stats, refresh, refreshing } = useLibrary();
  const folder = stats?.mediaRootHint ?? 'media/serie';
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-page pb-12 pt-24">
      <div className="pointer-events-none absolute left-1/2 top-[-30%] h-[70rem] w-[70rem] -translate-x-1/2 rounded-full" style={{ background: 'radial-gradient(circle, rgba(124,58,237,0.2), transparent 60%)' }} />
      <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} className="relative z-10 w-full max-w-[46rem] text-center">
        <LogoMark className="mx-auto h-20 w-20 drop-shadow-[0_1rem_2rem_rgba(124,58,237,0.4)]" />
        <h1 className="mt-8 font-display text-headline">Tu sala está lista</h1>
        <p className="mx-auto mt-4 max-w-[34rem] text-lead text-ink-300">
          Copia tus series en <strong className="font-semibold text-white">{folder}/</strong> y pulsa «Buscar series». NovaPlay las detecta, organiza las temporadas y prepara carátulas y miniaturas.
        </p>
        <div className="mx-auto mt-8 max-w-[30rem] rounded-card bg-white/[0.04] p-5 text-left font-mono text-[0.9rem] leading-7 text-ink-300">
          <div className="mb-1 flex items-center gap-2 text-white"><FolderOpen className="h-[1.1rem] w-[1.1rem] text-flix" /> {folder}/</div>
          <pre className="whitespace-pre font-mono">{`└── Mi Serie/
    ├── poster.jpg      (opcional)
    ├── backdrop.jpg    (opcional)
    ├── Season 01/
    │   ├── S01E01.mp4
    │   └── S01E02.mp4
    └── Specials/S00E01.mp4`}</pre>
        </div>
        <p className="mt-4 text-caption text-ink-400">Recomendado: MP4 con vídeo H.264 y audio AAC.</p>
        <button type="button" data-focusable data-autofocus onClick={() => void refresh()} disabled={refreshing} className="btn btn-brand press mt-8">
          <RefreshCw className={refreshing ? 'animate-spin' : ''} /> {refreshing ? 'Buscando…' : 'Buscar series'}
        </button>
      </motion.div>
    </main>
  );
}
