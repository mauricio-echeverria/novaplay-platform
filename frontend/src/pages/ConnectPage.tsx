import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PairLookup } from '@contracts/connect';
import { ConnectError, connectApi } from '../lib/connectClient';
import { useProfileStore } from '../state/profile';

type Step = { k: 'enter' } | { k: 'review'; p: PairLookup } | { k: 'done'; name: string } | { k: 'rejected' };

/** Móvil: abre el QR (/connect?t=…) o escribe el código; confirma explícitamente con el perfil activo. Sin dependencias del navegador de escritorio (Safari iOS ok). */
export function ConnectPage() {
  const { phase, profile } = useProfileStore();
  const [step, setStep] = useState<Step>({ k: 'enter' });
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const done = useRef(false);

  const open = async (input: { token?: string; code?: string }) => {
    setErr(''); setBusy(true);
    try { const p = await connectApi.lookup(input); setName(p.deviceName); setStep({ k: 'review', p }); }
    catch (e) { setErr(e instanceof ConnectError ? e.message : 'Error de red.'); }
    finally { setBusy(false); }
  };
  // El token del QR se lee una vez y se quita de la URL/historial.
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const t = new URLSearchParams(window.location.search).get('t');
    if (t) { window.history.replaceState(null, '', '/connect'); void open({ token: t }); }
  }, []);

  const approve = async (p: PairLookup) => {
    setErr(''); setBusy(true);
    try { await connectApi.approve(p.id, name.trim() || p.deviceName); setStep({ k: 'done', name: name.trim() || p.deviceName }); }
    catch (e) { setErr(e instanceof ConnectError ? e.message : 'Error de red.'); }
    finally { setBusy(false); }
  };
  const reject = async (p: PairLookup) => { await connectApi.reject(p.id).catch(() => undefined); setStep({ k: 'rejected' }); };

  const box = 'mx-auto w-full max-w-[26rem] px-page pb-24 pt-24';
  if (phase !== 'active' || !profile) {
    return <main className={box}><h1 className="font-display text-headline">Vincular dispositivo</h1><p className="mt-3 text-ink-300">Para vincular un televisor necesitas un perfil activo en este celular. <Link to="/profile" className="font-semibold text-white underline">Crear o elegir un perfil</Link>.</p></main>;
  }
  return (
    <main className={box}>
      <h1 className="font-display text-headline">Vincular dispositivo</h1>
      {step.k === 'enter' && (
        <form className="mt-4" onSubmit={(e) => { e.preventDefault(); if (/^\d{6}$/.test(code)) void open({ code }); }}>
          <p className="text-ink-300">Escribe el código de 6 dígitos que muestra tu televisor, o escanea su QR con la cámara.</p>
          <input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label="Código de vinculación"
            className="mt-4 h-16 w-full rounded-card bg-ink-800 text-center font-display text-[2rem] tabular-nums tracking-[0.3em]" placeholder="000000" />
          <button type="submit" disabled={busy || code.length !== 6} className="btn btn-brand mt-4 h-12 w-full">{busy ? 'Buscando…' : 'Continuar'}</button>
        </form>
      )}
      {step.k === 'review' && (
        <div className="mt-4">
          <p className="text-ink-300">Un dispositivo quiere vincularse a NovaPlay. Solo apruébalo si lo tienes delante.</p>
          <dl className="mt-4 rounded-card bg-ink-800 p-4 text-body">
            <dt className="eyebrow text-ink-400">Dispositivo solicitante</dt><dd className="font-semibold">{step.p.deviceName}</dd>
            <dt className="eyebrow mt-3 text-ink-400">Se vinculará al perfil</dt><dd className="font-semibold">{profile.name}</dd>
          </dl>
          <label className="mt-4 block text-caption text-ink-300">Nombre del dispositivo
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="mt-1 h-12 w-full rounded-card bg-ink-800 px-4 text-body text-white" />
          </label>
          <button type="button" disabled={busy} onClick={() => void approve(step.p)} className="btn btn-brand mt-4 h-12 w-full">{busy ? 'Vinculando…' : `Aprobar y vincular a ${profile.name}`}</button>
          <button type="button" disabled={busy} onClick={() => void reject(step.p)} className="btn btn-secondary mt-2 h-12 w-full">Rechazar</button>
          <p className="mt-3 text-micro text-ink-400">Caduca a las {new Date(step.p.expiresAt).toLocaleTimeString()}. ¿Otro perfil? Cámbialo antes en <Link to="/profile" className="underline">Perfiles</Link>.</p>
        </div>
      )}
      {step.k === 'done' && (
        <div className="mt-4"><p className="text-lead font-semibold text-ok">«{step.name}» quedó vinculado.</p>
          <Link to="/remote" className="btn btn-brand mt-4 h-12 w-full">Abrir el control remoto</Link></div>
      )}
      {step.k === 'rejected' && <div className="mt-4"><p className="text-lead font-semibold">Vinculación rechazada.</p><button type="button" onClick={() => { setStep({ k: 'enter' }); setCode(''); }} className="btn btn-secondary mt-4 h-12 w-full">Volver</button></div>}
      {err && <p role="alert" className="mt-4 rounded-card bg-warn/10 px-4 py-3 text-caption text-warn">{err}</p>}
    </main>
  );
}
