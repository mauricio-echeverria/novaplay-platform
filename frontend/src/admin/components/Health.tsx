import type { HealthReport, HealthStatus } from '@contracts/admin';
import { RefreshCw } from 'lucide-react';
import { usePoll } from '../hooks/usePoll';
import { ago } from '../services/format';
import { Badge, Button, Card, Loading, type Tone } from './ui';

export const HEALTH_TONE: Record<HealthStatus, Tone> = { healthy: 'green', degraded: 'yellow', unhealthy: 'red', unknown: 'gray' };
export const HEALTH_LABEL: Record<HealthStatus, string> = { healthy: 'Saludable', degraded: 'Degradado', unhealthy: 'No saludable', unknown: 'Desconocido' };

export function HealthPanel() {
  const { data, error, reload, updatedAt } = usePoll<HealthReport>('/health', 20_000);
  return (
    <Card
      title="Comprobaciones de salud"
      subtitle="Pruebas reales: leen, escriben y ejecutan; no basta con que el módulo exista."
      actions={
        <>
          {data && <Badge tone={HEALTH_TONE[data.status]}>{HEALTH_LABEL[data.status]}</Badge>}
          <Button variant="ghost" onClick={reload} aria-label="Volver a comprobar"><RefreshCw className="h-3.5 w-3.5" /></Button>
        </>
      }
    >
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {data.checks.map((c) => (
              <li key={c.id} className="rounded-md border border-[#1b2436] bg-[#0b111c] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.8125rem] font-medium text-[#dbe3f1]">{c.name}</span>
                  <Badge tone={HEALTH_TONE[c.status]}>{HEALTH_LABEL[c.status]}</Badge>
                </div>
                <p className="mt-1 text-[0.75rem] leading-4 text-[#9aa7bd]">{c.message}</p>
                <p className="mt-1 text-[0.6875rem] text-[#5d6b85]">{c.durationMs} ms</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.6875rem] text-[#5d6b85]">Última comprobación {ago(updatedAt)}</p>
        </>
      )}
    </Card>
  );
}
