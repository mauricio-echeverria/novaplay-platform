import { AnimatePresence, motion } from 'framer-motion';
import { useLibrary } from '../state/LibraryContext';

export function Toast() {
  const { toast } = useLibrary();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-h)+1.5rem)] z-[100] flex justify-center px-4" role="status" aria-live="polite">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="rounded-pill bg-ink-100 px-6 py-3 text-body font-semibold text-ink-950 shadow-lift"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
