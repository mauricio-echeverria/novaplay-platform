import { useEffect, useState, type ReactNode } from 'react';
import { getSetupStatus, type SetupStatus } from '../../lib/setup';
import { SetupWizard } from './SetupWizard';

/**
 * Decide si mostrar el asistente de primera instalación. Si el servidor no responde o la instalación
 * ya está configurada, la aplicación normal se muestra sin cambios.
 */
export function SetupGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SetupStatus | null>(null);

  useEffect(() => {
    let alive = true;
    getSetupStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus({ needed: false }));
    return () => {
      alive = false;
    };
  }, []);

  if (status === null) return null;
  if (status.needed) return <SetupWizard initial={status} />;
  return <>{children}</>;
}
