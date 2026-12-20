import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PairStartResponse, PairStatus } from '@contracts/connect';
import { Logo } from '../components/Logo';
import { QrCode } from '../components/connect/QrCode';
import { ConnectError, connectApi, writePaired } from '../lib/connectClient';
import { writeSaved } from '../lib/profileAuth';

const LABEL: Record<PairStatus | 'error', string> = {
  waiting: 'Esperando a que escanees el código…', authorizing: 'Autorizando en tu celular…', connected: 'Conectado. Abriendo NovaPlay…',
  expired: 'El código ha expirado.', rejected: 'La vinculación fue rechazada.', cancelled: 'Vinculación cancelada.', error: 'No se pudo iniciar la vinculación.',
};
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Pantalla del televisor: QR + código de 6 dígitos. Pensada para mando a distancia (dos botones enfocables). */
export function PairTvPage() {
  const navigate = useNavigate();
  const [req, setReq] = useState<PairStartResponse | null>(null);
  const [status, setStatus] = useState<PairStatus | 'error'>('waiting');
  const [msg, setMsg] = useState('');
  const [left, setLeft] = useState(300);
  const live = useRef<PairStartResponse | null>(null);

  const begin = useCallback(async () => {
    setStatus('waiting'); setMsg('');
    try {
      const r = await connectApi.startPair();
      live.current = r; setReq(r); setLeft(Math.round((r.expiresAt - Date.now()) / 1000));
    } catch (e) { live.current = null; setReq(null); setStatus('error'); setMsg(e instanceof ConnectError ? e.message : 'Error de red.'); }
  }, []);
  useEffect(() => { void begin(); }, [begin]);

  // Sondeo del estado + cuenta atrás (el servidor es la fuente de verdad del vencimiento).
  useEffect(() => {
    if (!req || status === 'expired' || status === 'rejected' || status === 'cancelled' || status === 'connected' || status === 'error') return undefined;
    const poll = window.setInterval(async () => {
      try {
        const st = await connectApi.pairStatus(req.id, req.pollSecret);
        setStatus(st.status);
        if (st.status === 'connected' && st.grant) {
          writePaired({ deviceId: st.grant.deviceId, deviceToken: st.grant.deviceToken, name: st.grant.name, profileId: st.grant.profileId });
          writeSaved({ profileId: st.grant.profileId, token: st.grant.profileToken });
          window.setTimeout(() => window.location.replace('/'), 900);
        }
      } catch { /* reintento en el siguiente ciclo */ }
    }, 1500);
    const tick = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => { window.clearInterval(poll); window.clearInterval(tick); };
  }, [req, status]);

  useEffect(() => () => { const r = live.current; if (r) void connectApi.cancelPair(r.id, r.pollSecret).catch(() => undefined); }, []);

  const cancel = async () => {
    if (req) await connectApi.cancelPair(req.id, req.pollSecret).catch(() => undefined);
    live.current = null;
    navigate(-1);
  };
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const url = req ? `${window.location.origin}/connect?t=${encodeURIComponent(req.token)}` : '';
  const dead = status === 'expired' || status === 'rejected' || status === 'cancelled' || status === 'error';

  return (
    <main className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-ink-950 px-page text-center">
      <Logo className="h-9" />
      <h1 className="mt-8 font-display text-headline">Vincular dispositivo</h1>
      <p className="mt-2 max-w-[34rem] text-lead text-ink-300">Escanea el código con tu celular o escribe el código numérico en <span className="font-semibold text-white">{window.location.host}/connect</span>.</p>
      {local && <p className="mt-3 max-w-[34rem] rounded-card bg-warn/10 px-4 py-2 text-caption text-warn">Estás en «{window.location.hostname}»: el celular no podrá abrir esta dirección. Abre NovaPlay en el televisor con la dirección de red local del servidor.</p>}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-10">
        <div className={dead || status === 'connected' ? 'opacity-30' : ''}>{req ? <QrCode value={url} size={260} label="Código QR de vinculación" /> : <div className="h-[260px] w-[260px] animate-pulse rounded-card bg-ink-800" />}</div>
        <div className="text-left">
          <p className="eyebrow text-ink-400">Código</p>
          <p className="font-display text-[3.5rem] font-bold tabular-nums tracking-[0.2em]" aria-label={req ? `Código ${req.code.split('').join(' ')}` : undefined}>{req && !dead ? req.code : '——————'}</p>
          <p className="mt-2 text-caption tabular-nums text-ink-300">{dead ? '' : `Caduca en ${fmt(left)}`}</p>
        </div>
      </div>
      <p role="status" aria-live="polite" className={`mt-8 text-lead font-semibold ${status === 'connected' ? 'text-ok' : dead ? 'text-warn' : ''}`}>{msg || LABEL[status]}</p>
      <div className="mt-6 flex gap-3">
        <button type="button" data-focusable data-autofocus onClick={() => void begin()} className={`btn ${dead ? 'btn-brand' : 'btn-secondary'} h-12 px-8`}>Regenerar código</button>
        <button type="button" data-focusable onClick={() => void cancel()} className="btn btn-quiet h-12 px-8">Cancelar</button>
      </div>
      <p className="mt-8 max-w-[38rem] text-micro text-ink-400">El código es de un solo uso, caduca a los 5 minutos y no contiene tu PIN. Tendrás que confirmar en tu celular con tu perfil. NovaPlay funciona solo en tu red local.</p>
    </main>
  );
}
