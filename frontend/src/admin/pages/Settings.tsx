import type { SettingsResponse } from '@contracts/admin';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Modal, Notice, PageHeader, Segmented, Td, Th, inputCls } from '../components/ui';
import { usePoll } from '../hooks/usePoll';
import { post } from '../services/api';
import { ago, bytes, dateTime } from '../services/format';

export default function SettingsPage() {
  const { data, error, reload } = usePoll<SettingsResponse>('/settings');
  const [edit, setEdit] = useState<SettingsResponse['devices'][number] | null>(null);
  const [name, setName] = useState('');
  const [maint, setMaint] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  if (!data) return <Loading error={error} />;
  const rows: Array<[string, string]> = [
    ['Muestreo de métricas', `${data.metricsIntervalMs / 1000} s (METRICS_INTERVAL_MS)`],
    ['Retención por minuto', `${data.retention.minuteDays} días (RETENTION_MINUTE_DAYS)`],
    ['Retención por hora', `${data.retention.hourDays} días (RETENTION_HOUR_DAYS)`],
    ['Retención de eventos y reproducciones', `${data.retention.eventDays} días (RETENTION_EVENT_DAYS)`],
    ['Retención de registros', `${data.retention.logDays} días (RETENTION_LOG_DAYS)`],
    ['Desconexión por inactividad', `${data.sessionTimeoutSeconds} s sin latido (SESSION_TIMEOUT_SECONDS)`],
    ['Sesión de administrador', `${data.adminIdleMinutes} min de inactividad (ADMIN_IDLE_MINUTES)`],
    ['Trabajos multimedia simultáneos', `${data.mediaConcurrency} (MEDIA_JOB_CONCURRENCY)`],
    ['Base de datos', `${bytes(data.database.sizeBytes)} · esquema v${data.database.schemaVersion}`],
    ['Registros en disco', `${data.logs.files} archivo(s) · ${bytes(data.logs.bytes)}`],
  ];
  const save = async (value: string | null) => {
    if (!edit) return;
    await post(`/devices/${edit.id}/name`, { name: value });
    setEdit(null);
    reload();
  };
  return (
    <>
      <PageHeader title="Ajustes" subtitle="Configuración efectiva. Se cambia en el archivo .env y se reinicia NovaPlay (el nivel de registro se puede cambiar aquí al instante)." />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Configuración">
          <dl className="space-y-2 text-[0.8125rem]">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-[#7d8aa3]">{k}</dt><dd className="text-right text-[#dbe3f1]">{v}</dd></div>)}</dl>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#1b2436] pt-3"><span className="text-[0.8125rem] text-[#7d8aa3]">Nivel de registro</span>
            <Segmented label="Nivel de registro" value={data.logLevel} onChange={(l) => void post('/logs/level', { level: l }).then(reload)} options={[{ value: 'debug', label: 'DEBUG' }, { value: 'info', label: 'INFO' }, { value: 'warn', label: 'WARN' }, { value: 'error', label: 'ERROR' }]} /></div>
        </Card>
        <Card title="Seguridad de acceso">
          <Notice tone={data.access.transport === 'https' ? 'green' : 'yellow'}>{data.access.note}</Notice>
          <ul className="mt-3 list-disc space-y-1 pl-4 text-[0.8125rem] text-[#9aa7bd]">
            <li>Contraseña con hash scrypt; sesión en cookie HttpOnly + SameSite=Strict, caduca por inactividad.</li>
            <li>Token CSRF y comprobación de Origin en cada acción; límite de intentos por IP; auditoría de acciones.</li>
            <li>La IP del cliente es la del socket: no se confía en cabeceras de proxy.</li>
            <li>La reproducción sigue sin contraseña dentro de tu LAN. No abras puertos a Internet.</li>
          </ul>
        </Card>
        <Card title="Mantenimiento" subtitle="Solo cachés regenerables y copias de la base. Nunca toca tus vídeos.">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void post<{ file: string }>('/db/backup').then((r) => setMaint({ tone: 'green', text: `Copia creada: data/${r.file}` })).catch(() => setMaint({ tone: 'red', text: 'No se pudo crear la copia.' }))}>Copia de la base de datos</Button>
            <Button onClick={() => void post<{ name: string; files: number; bytes: number }>('/backups/app').then((r) => { setMaint({ tone: 'green', text: `Copia de la aplicación creada: data/backups/${r.name} (${r.files} archivos, ${bytes(r.bytes)}; sin vídeos).` }); reload(); }).catch(() => setMaint({ tone: 'red', text: 'No se pudo crear la copia de la aplicación.' }))}>Copia de la aplicación</Button>
            <Button variant="danger" onClick={() => setConfirmClear(true)}>Limpiar caché de reproducción</Button>
          </div>
          {maint && <div className="mt-3"><Notice tone={maint.tone}>{maint.text}</Notice></div>}
        </Card>
        <Card title="Dispositivos conocidos" subtitle="Los nombres los pones tú; un dispositivo no es una persona.">
          {data.devices.length === 0 ? <Empty>Aún no se ha conectado ningún dispositivo.</Empty> : (
            <ul className="divide-y divide-[#1b2436]">{data.devices.slice(0, 12).map((d) => <li key={d.id} className="flex items-center justify-between gap-2 py-2 text-[0.8125rem]"><div className="min-w-0"><div className="truncate text-[#dbe3f1]">{d.name}</div><div className="text-[0.6875rem] text-[#5d6b85]">{d.ip} · {ago(d.lastSeen)}</div></div><Button variant="ghost" aria-label={`Renombrar ${d.name}`} onClick={() => { setEdit(d); setName(d.customName ?? ''); }}><Pencil className="h-3.5 w-3.5" /></Button></li>)}</ul>
          )}
        </Card>
        <Card title="Auditoría de administración" subtitle="Últimas acciones (inicios de sesión, regeneraciones, reintentos…)">
          {data.audit.length === 0 ? <Empty>Sin acciones registradas.</Empty> : (
            <div className="-mx-4 max-h-72 overflow-auto"><table className="w-full"><thead><tr><Th>Fecha</Th><Th>Acción</Th><Th>IP</Th><Th>Resultado</Th></tr></thead>
              <tbody className="divide-y divide-[#1b2436]">{data.audit.map((a, i) => <tr key={i}><Td className="text-[#9aa7bd]">{dateTime(a.ts)}</Td><Td>{a.action}{a.target ? <span className="text-[#5d6b85]"> · {a.target}</span> : null}</Td><Td className="font-mono text-[0.75rem]">{a.ip}</Td><Td><Badge tone={a.ok ? 'green' : 'red'}>{a.ok ? 'OK' : 'Fallo'}</Badge></Td></tr>)}</tbody></table></div>
          )}
        </Card>
      </div>
      {confirmClear && (
        <Modal title="Limpiar caché de reproducción" onClose={() => setConfirmClear(false)} footer={<><Button onClick={() => setConfirmClear(false)}>Cancelar</Button><Button variant="danger" onClick={() => { setConfirmClear(false); void post<{ removed: number; bytes: number; kept: number }>('/cache/clear', { confirm: true }).then((r) => { setMaint({ tone: 'green', text: `${r.removed} variante(s) eliminadas (${bytes(r.bytes)}); ${r.kept} en uso conservadas.` }); reload(); }).catch(() => setMaint({ tone: 'red', text: 'No se pudo limpiar la caché.' })); }}>Limpiar</Button></>}>
          Se borrarán las versiones adaptadas (remux/conversión). Se regeneran al reproducir; las que se están viendo se conservan. Los originales no se tocan.
        </Modal>
      )}
      {edit && (
        <Modal title="Nombre del dispositivo" onClose={() => setEdit(null)} footer={<><Button onClick={() => void save(null)}>Quitar nombre</Button><Button variant="primary" onClick={() => void save(name)}>Guardar</Button></>}>
          <input autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="p. ej. Televisor del salón" className={`${inputCls} w-full`} />
        </Modal>
      )}
    </>
  );
}
