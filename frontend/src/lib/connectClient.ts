import type { CommandRequest, CommandResult, CommandType, ConnectDeviceDto, ConnectEvent, PairLookup, PairStartResponse, PairStatusResponse, PlayerSnapshot } from '@contracts/connect';
import { PROFILE_HEADER, getProfileToken } from './profileAuth';

/** Credencial de ESTE dispositivo como televisor vinculado. Revocable desde «Mis dispositivos» y el Control Center. */
const KEY = 'novaplay:paired:v1';
export interface PairedSelf { deviceId: string; deviceToken: string; name: string; profileId: string }

export function readPaired(): PairedSelf | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PairedSelf> | null;
    return v && typeof v.deviceToken === 'string' && typeof v.deviceId === 'string' ? { deviceId: v.deviceId, deviceToken: v.deviceToken, name: String(v.name ?? ''), profileId: String(v.profileId ?? '') } : null;
  } catch { return null; }
}
export function writePaired(p: PairedSelf | null): void {
  try { if (p) localStorage.setItem(KEY, JSON.stringify(p)); else localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ }
}

export class ConnectError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

async function call<T>(method: string, path: string, opts: { body?: unknown; profile?: boolean; device?: boolean; poll?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.profile) { const t = getProfileToken(); if (t) headers[PROFILE_HEADER] = t; }
  if (opts.device) { const d = readPaired(); if (d) headers['X-NovaPlay-Device'] = d.deviceToken; }
  if (opts.poll) headers['X-NovaPlay-Poll'] = opts.poll;
  let res: Response;
  try { res = await fetch(`/api/connect${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }); }
  catch { throw new ConnectError(0, 'NETWORK', 'No se pudo conectar con NovaPlay.'); }
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } } & T;
  if (!res.ok) throw new ConnectError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? `Error ${res.status}`);
  return json;
}

export const connectApi = {
  startPair: () => call<PairStartResponse>('POST', '/pair/start', { body: {} }),
  pairStatus: (id: string, secret: string) => call<PairStatusResponse>('GET', `/pair/${id}/status`, { poll: secret }),
  cancelPair: (id: string, secret: string) => call<{ ok: true }>('POST', `/pair/${id}/cancel`, { poll: secret, body: {} }),
  lookup: (input: { token?: string; code?: string }) => call<PairLookup>('POST', '/pair/lookup', { body: input }),
  approve: (id: string, name: string) => call<{ ok: true }>('POST', `/pair/${id}/approve`, { profile: true, body: { confirm: true, name } }),
  reject: (id: string) => call<{ ok: true }>('POST', `/pair/${id}/reject`, { body: {} }),
  devices: async () => (await call<{ devices: ConnectDeviceDto[] }>('GET', '/devices', { profile: true })).devices,
  rename: async (id: string, name: string) => (await call<{ devices: ConnectDeviceDto[] }>('PATCH', `/devices/${id}`, { profile: true, body: { name } })).devices,
  prefer: async (id: string) => (await call<{ devices: ConnectDeviceDto[] }>('PATCH', `/devices/${id}`, { profile: true, body: { preferred: true } })).devices,
  unlink: async (id: string) => (await call<{ devices: ConnectDeviceDto[] }>('DELETE', `/devices/${id}`, { profile: true })).devices,
  command: (deviceId: string, type: CommandType, params?: Record<string, unknown>, replace = false) => {
    const body: CommandRequest = { cmdId: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`, type, params, replace };
    return call<CommandResult>('POST', `/devices/${deviceId}/command`, { profile: true, body });
  },
  deviceState: (snapshot: PlayerSnapshot) => call<{ ok: true }>('POST', '/device/state', { device: true, body: snapshot }),
  deviceAck: (cmdId: string, status: 'ok' | 'error' | 'unsupported' | 'blocked', message = '') => call<{ ok: true }>('POST', '/device/ack', { device: true, body: { cmdId, status, message } }),
  ticket: async (as: 'device' | 'controller') => (await call<{ ticket: string }>('POST', '/ticket', as === 'device' ? { device: true, body: {} } : { profile: true, body: {} })).ticket,
};

export interface Subscription { close: () => void }

/**
 * SSE autenticado con ticket de un solo uso, con reconexión (espera creciente 1→15 s) y detección de silencio:
 * el servidor envía un latido cada 15 s; si pasan 40 s sin nada se reconecta.
 */
export function subscribe(as: 'device' | 'controller', onEvent: (e: ConnectEvent) => void, onStatus: (online: boolean) => void): Subscription {
  let es: EventSource | null = null;
  let closed = false;
  let retry = 1000;
  let watchdog = 0;
  let timer = 0;
  const arm = () => { window.clearTimeout(watchdog); watchdog = window.setTimeout(() => es?.dispatchEvent(new Event('error')), 40_000); };
  const open = async () => {
    if (closed) return;
    try {
      const ticket = await connectApi.ticket(as);
      if (closed) return;
      es = new EventSource(`/api/connect/events?as=${as}&ticket=${encodeURIComponent(ticket)}`);
      es.onopen = () => { retry = 1000; onStatus(true); arm(); };
      es.onmessage = (m) => { arm(); try { onEvent(JSON.parse(m.data) as ConnectEvent); } catch { /* mensaje ilegible */ } };
      es.onerror = () => { es?.close(); es = null; window.clearTimeout(watchdog); onStatus(false); schedule(); };
    } catch (e) {
      onStatus(false);
      if (e instanceof ConnectError && (e.status === 401 || e.status === 403)) { onEvent({ type: 'revoked' }); return; }
      schedule();
    }
  };
  const schedule = () => { if (closed) return; window.clearTimeout(timer); timer = window.setTimeout(() => void open(), retry); retry = Math.min(retry * 2, 15_000); };
  void open();
  return { close: () => { closed = true; es?.close(); window.clearTimeout(watchdog); window.clearTimeout(timer); } };
}

// ── Agente del televisor: registro del reproductor y ejecución de comandos ────────
export interface PlayerBridge {
  snapshot: () => PlayerSnapshot;
  exec: (type: CommandType, params: Record<string, unknown>) => Promise<'ok' | 'unsupported' | string>;
}
let bridge: PlayerBridge | null = null;
let notifyFn: (() => void) | null = null;
export const registerPlayerBridge = (b: PlayerBridge | null) => { bridge = b; notifyFn?.(); };
/** El reproductor avisa de un cambio relevante (play/pausa/seek/pistas) para informar al celular sin esperar al siguiente latido. */
export const notifyPlayerChange = () => notifyFn?.();

/**
 * «open» se confirma solo cuando el reproductor del televisor informa del resultado real (arrancó / falló / autoplay bloqueado).
 * El reproductor llama a `resolveOpen`; si no hay respuesta a tiempo, el resultado es un error (nunca un éxito supuesto).
 */
const openWaiters = new Map<string, (r: { status: 'ok' | 'error' | 'blocked'; message: string }) => void>();
export const resolveOpen = (episodeId: string, status: 'ok' | 'error' | 'blocked', message = '') => { openWaiters.get(episodeId)?.({ status, message }); };
const waitOpen = (episodeId: string, ms: number) => new Promise<{ status: 'ok' | 'error' | 'blocked'; message: string }>((resolve) => {
  const done = (r: { status: 'ok' | 'error' | 'blocked'; message: string }) => { window.clearTimeout(t); openWaiters.delete(episodeId); resolve(r); };
  const t = window.setTimeout(() => done({ status: 'error', message: 'El televisor no logró iniciar la reproducción a tiempo.' }), ms);
  openWaiters.set(episodeId, done);
});

const IDLE_SNAPSHOT: PlayerSnapshot = {
  episodeId: null, state: 'idle', position: 0, duration: 0, title: null, seriesName: null, season: null, number: null, movie: false, posterUrl: null,
  hasNext: false, hasPrevious: false, audio: [], audioSel: null, subtitles: [], subtitleSel: null, volume: 1, caps: [],
};

export interface AgentHooks { open: (episodeId: string) => void; onRevoked: () => void; onStatus: (online: boolean) => void }

/** Arranca la conexión del televisor vinculado. Devuelve la función de parada. */
export function startDeviceAgent(h: AgentHooks): () => void {
  let lastSeq = 0;
  const seenCmd = new Set<string>();
  let lastSent = 0;
  let throttled = 0;
  const report = () => {
    lastSent = Date.now();
    void connectApi.deviceState(bridge?.snapshot() ?? IDLE_SNAPSHOT).catch((e) => { if (e instanceof ConnectError && e.status === 401) h.onRevoked(); });
  };
  notifyFn = () => { if (Date.now() - lastSent > 400) report(); else if (!throttled) throttled = window.setTimeout(() => { throttled = 0; report(); }, 400); };

  const run = async (e: Extract<ConnectEvent, { type: 'command' }>) => {
    if (seenCmd.has(e.cmdId)) { void connectApi.deviceAck(e.cmdId, 'ok').catch(() => undefined); return; } // duplicado: se confirma sin reejecutar
    if (e.seq <= lastSeq || Date.now() > e.expiresAt) { void connectApi.deviceAck(e.cmdId, 'error', 'Comando vencido o fuera de orden.').catch(() => undefined); return; }
    lastSeq = e.seq;
    seenCmd.add(e.cmdId);
    if (seenCmd.size > 100) seenCmd.delete(seenCmd.values().next().value as string);
    try {
      if (e.command === 'open') {
        const id = String(e.params.episodeId);
        const snap = bridge?.snapshot();
        if (snap?.episodeId === id && snap.state === 'playing') { void connectApi.deviceAck(e.cmdId, 'ok'); return; } // ya se está reproduciendo
        const waiting = waitOpen(id, 27_000);
        h.open(id);
        const r = await waiting;
        void connectApi.deviceAck(e.cmdId, r.status, r.message).catch(() => undefined);
        return;
      }
      const r = bridge ? await bridge.exec(e.command, e.params) : 'unsupported';
      void connectApi.deviceAck(e.cmdId, r === 'ok' ? 'ok' : r === 'unsupported' ? 'unsupported' : 'error', r === 'ok' || r === 'unsupported' ? '' : r);
    } catch (err) {
      void connectApi.deviceAck(e.cmdId, 'error', err instanceof Error ? err.message.slice(0, 120) : 'Error').catch(() => undefined);
    }
    notifyFn?.();
  };

  let tick = 0;
  const sub = subscribe('device', (e) => {
    if (e.type === 'command') void run(e);
    else if (e.type === 'revoked') h.onRevoked();
    else if (e.type === 'hello') { lastSeq = 0; report(); }
  }, (online) => { h.onStatus(online); if (online) report(); });
  tick = window.setInterval(report, 2000);
  return () => { sub.close(); window.clearInterval(tick); window.clearTimeout(throttled); notifyFn = null; };
}
