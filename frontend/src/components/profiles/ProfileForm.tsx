import { useState } from 'react';
import type { ProfilePublic } from '@contracts/profile';
import { usePinDialog } from './PinDialog';
import { Avatar, AVATAR_ICONS, AVATAR_KEYS, PROFILE_COLORS } from './Avatar';

export interface ProfileFormValue {
  name: string;
  avatar: string;
  color: string;
  /** undefined = sin cambios; '' = quitar PIN; otro = nuevo PIN */
  pin?: string;
}

/** Crear o editar un perfil. Todos los controles son focusables para mando a distancia. */
export function ProfileForm({
  initial, submitLabel, onSubmit, onCancel, error, busy, pinEditable = true,
}: {
  initial?: Partial<ProfilePublic>;
  submitLabel: string;
  onSubmit: (v: ProfileFormValue) => void;
  onCancel: () => void;
  error?: string | null;
  busy?: boolean;
  pinEditable?: boolean;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [avatar, setAvatar] = useState(initial?.avatar ?? 'nova');
  const [color, setColor] = useState(initial?.color ?? PROFILE_COLORS[0]!);
  const [pinMode, setPinMode] = useState<'keep' | 'set' | 'remove'>('keep');
  const [pin, setPin] = useState('');
  const { ask, dialog } = usePinDialog();
  const pinOk = pinMode !== 'set' || /^\d{4,8}$/.test(pin);
  const valid = name.trim().length > 0 && pinOk;
  const hadPin = Boolean(initial?.hasPin);
  const submit = () => valid && onSubmit({ name: name.trim(), avatar, color, pin: pinMode === 'set' ? pin : pinMode === 'remove' ? '' : undefined });

  return (
    <>
    {dialog}
    <form
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      className="mx-auto w-full max-w-[34rem] text-left"
    >
      <div className="mb-5 flex items-center gap-4">
        <Avatar avatar={avatar} color={color} size={5} />
        <label className="flex-1 text-caption text-ink-300">
          Nombre
          <input
            data-focusable data-autofocus maxLength={24} value={name} onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-md border border-white/15 bg-ink-800 px-3 py-2 text-base text-white outline-none focus:border-flix-400"
            placeholder="Nombre del perfil" autoComplete="off"
          />
        </label>
      </div>
      <p className="mb-2 text-caption text-ink-300">Avatar</p>
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Avatar">
        {AVATAR_KEYS.map((k) => {
          const Icon = AVATAR_ICONS[k];
          return (
            <button key={k} type="button" data-focusable role="radio" aria-checked={avatar === k} aria-label={k} onClick={() => setAvatar(k)}
              className={`flex h-11 w-11 items-center justify-center rounded-lg ${avatar === k ? 'bg-flix text-white' : 'bg-white/10 text-ink-200 hover:bg-white/20'}`}>
              <Icon className="h-5 w-5" />
            </button>
          );
        })}
      </div>
      <p className="mb-2 text-caption text-ink-300">Color</p>
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
        {PROFILE_COLORS.map((c) => (
          <button key={c} type="button" data-focusable role="radio" aria-checked={color === c} aria-label={c} onClick={() => setColor(c)}
            className={`h-9 w-9 rounded-full ${color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-ink-950' : ''}`} style={{ background: c }} />
        ))}
      </div>
      {pinEditable && (
        <div className="mb-4">
          <p className="mb-2 text-caption text-ink-300">PIN opcional (4 a 8 dígitos). Sin PIN, cualquier persona de tu red puede elegir este perfil.</p>
          <div className="flex flex-wrap items-center gap-2">
            {(hadPin ? (['keep', 'set', 'remove'] as const) : (['keep', 'set'] as const)).map((m) => (
              <button key={m} type="button" data-focusable onClick={() => { setPinMode(m); if (m === 'set' && !pin) void ask({ title: hadPin ? 'Nuevo PIN' : 'Crear PIN', confirm: true, okLabel: 'Guardar' }).then((v) => { if (v) setPin(v); else setPinMode('keep'); }); }}
                className={`btn ${pinMode === m ? 'btn-brand' : 'btn-secondary'} h-10 px-4 text-sm`}>
                {m === 'keep' ? (hadPin ? 'Mantener PIN' : 'Sin PIN') : m === 'set' ? (hadPin ? 'Cambiar PIN' : 'Poner PIN') : 'Quitar PIN'}
              </button>
            ))}
            {pinMode === 'set' && (
              <button type="button" data-focusable onClick={() => void ask({ title: hadPin ? 'Nuevo PIN' : 'Crear PIN', confirm: true, okLabel: 'Guardar' }).then((v) => { if (v) setPin(v); })}
                className="btn btn-secondary h-10 px-4 text-sm">{pin ? `PIN definido (${'•'.repeat(pin.length)}) · cambiar` : 'Introducir PIN…'}</button>
            )}
          </div>
        </div>
      )}
      <p role="alert" className="mb-3 min-h-[1.25rem] text-caption text-rose-300">{error ?? ''}</p>
      <div className="flex gap-2">
        <button type="submit" data-focusable disabled={!valid || busy} className="btn btn-brand h-11 px-6">{submitLabel}</button>
        <button type="button" data-focusable onClick={onCancel} className="btn btn-secondary h-11 px-6">Cancelar</button>
      </div>
    </form>
    </>
  );
}
