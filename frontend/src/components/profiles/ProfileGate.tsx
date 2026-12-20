import { Lock, Pencil, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ProfilePublic } from '@contracts/profile';
import { focusInitial } from '../../lib/spatialNav';
import { ProfileApiError, createProfile, selectProfile, useProfileStore } from '../../state/profile';
import { Logo } from '../Logo';
import { Avatar } from './Avatar';
import { PinPad } from './PinPad';
import { ProfileForm } from './ProfileForm';

type Mode = { k: 'pick' } | { k: 'pin'; p: ProfilePublic; manage: boolean } | { k: 'create' };

/** «¿Quién está viendo?» — elegir perfil NO es autenticarse como administrador; solo decide de quién son favoritos y progreso. */
export function ProfileGate() {
  const { profiles, lastProfileId } = useProfileStore();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>({ k: 'pick' });
  const [manage, setManage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Foco inicial: el último perfil de este dispositivo.
  useEffect(() => {
    const t = window.setTimeout(() => focusInitial(), 60);
    return () => window.clearTimeout(t);
  }, [mode.k]);

  // Atrás vuelve a la lista (captura antes del manejador global de navegación).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.key === 'BrowserBack') && mode.k !== 'pick') {
        if ((e.target as HTMLElement).tagName === 'INPUT' && e.key === 'Backspace') return;
        e.preventDefault();
        e.stopPropagation();
        setMode({ k: 'pick' });
        setError(null);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [mode.k]);

  const choose = async (p: ProfilePublic, pin: string | undefined, wantManage: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await selectProfile(p.id, pin);
      if (wantManage) navigate('/profile');
    } catch (e) {
      setError(e instanceof ProfileApiError ? e.message : 'No se pudo elegir el perfil.');
    } finally {
      setBusy(false);
    }
  };
  const onPick = (p: ProfilePublic) => (p.hasPin ? (setError(null), setMode({ k: 'pin', p, manage })) : void choose(p, undefined, manage));

  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-ink-950" role="dialog" aria-modal="true" aria-label="¿Quién está viendo?" data-focus-owner>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,rgba(124,58,237,0.28),transparent_70%)]" />
      <div className="relative mx-auto flex min-h-full max-w-[64rem] flex-col items-center justify-center px-6 py-10 text-center">
        <div className="mb-8 text-[0.9rem]"><Logo /></div>
        {mode.k === 'pick' && (
          <>
            <h1 className="mb-8 text-[clamp(1.6rem,4vw,2.6rem)] font-bold">¿Quién está viendo?</h1>
            <ul className="mb-10 flex flex-wrap justify-center gap-5 tv:gap-8">
              {profiles.map((p) => (
                <li key={p.id}>
                  <button
                    type="button" data-focusable data-focus-key={`profile-${p.id}`} data-autofocus={p.id === lastProfileId || (!lastProfileId && p === profiles[0]) ? '' : undefined}
                    onClick={() => onPick(p)} disabled={busy}
                    className="lift press group flex w-[7.5rem] flex-col items-center gap-3 rounded-card p-2 sm:w-[9rem] tv:w-[11rem]"
                    aria-label={`${p.name}${p.hasPin ? ', con PIN' : ''}${manage ? ', administrar' : ''}`}
                  >
                    <span className="relative">
                      <Avatar avatar={p.avatar} color={p.color} size={6.5} className="transition-transform group-hover:scale-105 group-focus:scale-105" />
                      {manage && <span className="absolute inset-0 flex items-center justify-center rounded-[22%] bg-black/55"><Pencil className="h-7 w-7" /></span>}
                      {p.hasPin && !manage && <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-ink-900 ring-2 ring-ink-950"><Lock className="h-3.5 w-3.5" /></span>}
                    </span>
                    <span className="max-w-full truncate text-[1.05rem] font-semibold text-ink-200 group-hover:text-white group-focus:text-white">{p.name}</span>
                  </button>
                </li>
              ))}
              {profiles.length < 12 && (
                <li>
                  <button type="button" data-focusable data-focus-key="profile-new" onClick={() => { setError(null); setMode({ k: 'create' }); }}
                    className="lift press group flex w-[7.5rem] flex-col items-center gap-3 rounded-card p-2 sm:w-[9rem] tv:w-[11rem]" aria-label="Añadir perfil">
                    <span className="flex h-[6.5rem] w-[6.5rem] items-center justify-center rounded-[22%] border-2 border-dashed border-white/25 text-ink-300 group-hover:text-white group-focus:text-white"><Plus className="h-9 w-9" /></span>
                    <span className="text-[1.05rem] font-semibold text-ink-300 group-hover:text-white group-focus:text-white">Añadir perfil</span>
                  </button>
                </li>
              )}
            </ul>
            <button type="button" data-focusable data-focus-key="profile-manage" onClick={() => setManage((m) => !m)} className={`btn ${manage ? 'btn-brand' : 'btn-secondary'} h-11 px-6`}>
              {manage ? 'Listo' : 'Administrar perfiles'}
            </button>
            <button type="button" data-focusable data-focus-key="profile-pair" onClick={() => navigate('/pair')} className="btn btn-quiet ml-3 h-11 px-6">
              Vincular dispositivo
            </button>
            <p className="mt-6 max-w-[34rem] text-caption text-ink-400">Elegir un perfil no es iniciar sesión: solo separa favoritos y progreso. Los perfiles sin PIN pueden ser elegidos por cualquiera en tu red.</p>
          </>
        )}
        {mode.k === 'pin' && (
          <>
            <Avatar avatar={mode.p.avatar} color={mode.p.color} size={5} className="mb-3" />
            <h1 className="mb-1 text-2xl font-bold">{mode.p.name}</h1>
            <p className="mb-6 text-ink-300">Introduce el PIN de este perfil</p>
            <PinPad error={error} busy={busy} onSubmit={(pin) => void choose(mode.p, pin, mode.manage)} />
            <button type="button" data-focusable onClick={() => { setMode({ k: 'pick' }); setError(null); }} className="btn btn-quiet mt-4 h-10 px-5">Volver</button>
          </>
        )}
        {mode.k === 'create' && (
          <>
            <h1 className="mb-6 text-2xl font-bold">Nuevo perfil</h1>
            <ProfileForm
              submitLabel="Crear y entrar" busy={busy} error={error} onCancel={() => { setMode({ k: 'pick' }); setError(null); }}
              onSubmit={async (v) => {
                setBusy(true); setError(null);
                try {
                  const p = await createProfile({ name: v.name, avatar: v.avatar, color: v.color, pin: v.pin || undefined });
                  await selectProfile(p.id, v.pin || undefined);
                } catch (e) {
                  setError(e instanceof ProfileApiError ? e.message : 'No se pudo crear el perfil.');
                } finally { setBusy(false); }
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
