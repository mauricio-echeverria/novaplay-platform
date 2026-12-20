import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { PlayLink } from '../components/connect/PlayLink';
import { Link, useNavigate } from 'react-router-dom';
import type { HistoryDto, ImportSummary, ProfilePrefs } from '@contracts/profile';
import { Avatar } from '../components/profiles/Avatar';
import { usePinDialog } from '../components/profiles/PinDialog';
import { ProfileForm } from '../components/profiles/ProfileForm';
import { AMBIENT_OPTIONS, getAmbientMinutes, setAmbientMinutes, type AmbientMinutes } from '../lib/ambientMode';
import { formatTime, timeAgo } from '../lib/format';
import { legacyFavorites } from '../state/favorites';
import {
  ProfileApiError, archiveProfile, createProfile, deleteHistoryEntry, importLocalData, leaveProfile, loadHistory, selectProfile, updateProfile, useProfileStore,
} from '../state/profile';
import { legacyProgress } from '../state/progress';
import { GridPage } from './PageShell';
import { MyDevices } from '../components/connect/MyDevices';

const LANGS: Array<[string, string]> = [['', 'Predeterminado del archivo'], ['jpn', 'Japonés'], ['spa', 'Español'], ['lat', 'Español latino'], ['eng', 'Inglés']];
const errMsg = (e: unknown) => (e instanceof ProfileApiError ? e.message : 'Algo salió mal.');

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-10 max-w-[44rem]">
    <h2 className="mb-3 text-xl font-bold">{title}</h2>
    {children}
  </section>
);

/** Gestión del perfil de este dispositivo: edición, preferencias, migración de datos locales, historial y cambio/archivo. */
export function ProfilePage() {
  const st = useProfileStore();
  return (
    <GridPage title="Perfiles" subtitle="Cada perfil guarda sus favoritos, su progreso y sus preferencias en el servidor de NovaPlay (tu red local).">
      {st.phase === 'active' && st.profile ? <Active /> : <FirstProfile />}
    </GridPage>
  );
}

/** Sin perfiles: el modo local sigue funcionando; crear uno activa la sincronización entre dispositivos. */
function FirstProfile() {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Section title="Crea tu primer perfil">
      <p className="mb-4 text-ink-300">Hoy tus favoritos y tu progreso viven solo en este navegador. Con un perfil se guardan en el servidor y puedes continuar en otro dispositivo. Después podrás importar lo que ya tienes aquí.</p>
      <ProfileForm
        submitLabel="Crear perfil" busy={busy} error={err} onCancel={() => history.back()}
        onSubmit={async (v) => {
          setBusy(true); setErr(null);
          try {
            const p = await createProfile({ name: v.name, avatar: v.avatar, color: v.color, pin: v.pin || undefined });
            await selectProfile(p.id, v.pin || undefined);
          } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
        }}
      />
    </Section>
  );
}

function Active() {
  const { profile } = useProfileStore();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const { ask, dialog: pinDialog } = usePinDialog();
  if (!profile) return null;

  const savePrefs = async (patch: ProfilePrefs) => {
    try { await updateProfile({ prefs: patch }); setMsg('Preferencias guardadas.'); setErr(null); } catch (e) { setErr(errMsg(e)); }
  };
  const p = profile.prefs;

  return (
    <>
      {pinDialog}
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Avatar avatar={profile.avatar} color={profile.color} size={5} />
        <div>
          <p className="text-2xl font-bold">{profile.name}</p>
          <p className="text-caption text-ink-400">{profile.hasPin ? 'Protegido con PIN' : 'Sin PIN: cualquier persona de tu red puede elegir este perfil'}</p>
        </div>
        <div className="ml-auto flex gap-2">
          <button type="button" data-focusable data-autofocus onClick={() => setEditing((e) => !e)} className="btn btn-secondary h-11 px-5">Editar perfil</button>
          <button type="button" data-focusable onClick={() => void leaveProfile().then(() => navigate('/'))} className="btn btn-secondary h-11 px-5">Cambiar de perfil</button>
        </div>
      </div>
      <p role="status" className="mt-3 min-h-[1.25rem] text-caption text-emerald-300">{msg ?? ''}</p>
      <p role="alert" className="min-h-[1.25rem] text-caption text-rose-300">{err ?? ''}</p>

      {editing && (
        <Section title="Editar perfil">
          <ProfileForm
            initial={profile} submitLabel="Guardar" busy={busy} error={err} onCancel={() => setEditing(false)}
            onSubmit={async (v) => {
              setBusy(true); setErr(null);
              try {
                const pinPatch = v.pin === undefined ? {} : { pin: v.pin === '' ? null : v.pin };
                let currentPin: string | undefined;
                if (v.pin !== undefined && profile.hasPin) {
                  const got = await ask({ title: 'PIN actual', hint: 'Confirma el cambio con el PIN actual', okLabel: 'Confirmar' });
                  if (got === null) { setBusy(false); return; }
                  currentPin = got;
                }
                await updateProfile({ name: v.name, avatar: v.avatar, color: v.color, ...pinPatch, currentPin });
                setEditing(false); setMsg('Perfil actualizado.');
              } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
            }}
          />
        </Section>
      )}

      <Section title="Mis dispositivos">
        <MyDevices />
        <Link to="/pair" data-focusable className="btn btn-secondary mt-4 h-11 px-6">Vincular este dispositivo (televisor)</Link>
      </Section>

      <Section title="Preferencias de reproducción">
        <p className="mb-3 text-caption text-ink-400">Solo se aplican si el episodio trae esa pista; si no, se usa la pista predeterminada del archivo.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <PrefSelect label="Idioma de audio" value={p.audioLang ?? ''} onChange={(v) => void savePrefs({ audioLang: v })} />
          <PrefSelect label="Idioma de subtítulos" value={p.subtitleLang ?? ''} onChange={(v) => void savePrefs({ subtitleLang: v })} />
          <Toggle label="Subtítulos activados" on={p.subtitlesOn === true} onChange={(v) => void savePrefs({ subtitlesOn: v })} />
          <Toggle label="Reproducir el siguiente episodio automáticamente" on={p.autoplay !== false} onChange={(v) => void savePrefs({ autoplay: v })} />
          <Toggle label="Omitir intro automáticamente" on={p.autoSkipIntro === true} onChange={(v) => void savePrefs({ autoSkipIntro: v })} />
          <Toggle label="Omitir resumen automáticamente" on={p.autoSkipRecap === true} onChange={(v) => void savePrefs({ autoSkipRecap: v })} />
          <Toggle label="Omitir créditos automáticamente" on={p.autoSkipCredits === true} onChange={(v) => void savePrefs({ autoSkipCredits: v })} />
          <label className="text-caption text-ink-300">Cuenta atrás del siguiente episodio
            <select data-focusable value={String(p.nextCountdown ?? 10)} onChange={(e) => void savePrefs({ nextCountdown: Number(e.target.value) })}
              className="mt-1 block w-full rounded-md border border-white/15 bg-ink-800 px-3 py-2 text-base text-white">
              {[3, 5, 10, 15, 20, 30].map((n) => <option key={n} value={n}>{n} s</option>)}
            </select>
          </label>
          <label className="text-caption text-ink-300">Velocidad
            <select data-focusable value={String(p.speed ?? 1)} onChange={(e) => void savePrefs({ speed: Number(e.target.value) })}
              className="mt-1 block w-full rounded-md border border-white/15 bg-ink-800 px-3 py-2 text-base text-white">
              {[0.75, 1, 1.25, 1.5, 2].map((s) => <option key={s} value={s}>{s}×</option>)}
            </select>
          </label>
        </div>
      </Section>

      <Section title="Este dispositivo">
        <p className="mb-3 text-caption text-ink-400">Estos ajustes son de este dispositivo y no cambian en tus otros equipos.</p>
        <AmbientSetting />
      </Section>

      <LocalImport />
      <History />

      <Section title="Archivar perfil">
        <p className="mb-3 text-caption text-ink-400">Archivar oculta el perfil de la pantalla de selección. No borra su historial, favoritos ni progreso; se puede restaurar desde el Control Center.</p>
        {!archiving ? (
          <button type="button" data-focusable onClick={() => setArchiving(true)} className="btn btn-secondary h-11 px-5">Archivar «{profile.name}»…</button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" data-focusable onClick={() => void (async () => {
              let pin: string | undefined;
              if (profile.hasPin) {
                const got = await ask({ title: 'PIN actual', hint: 'Necesario para archivar este perfil', okLabel: 'Archivar' });
                if (got === null) return;
                pin = got;
              }
              try { await archiveProfile(profile.id, pin); navigate('/'); } catch (e) { setErr(errMsg(e)); }
            })()} className="btn btn-brand h-11 px-5">Sí, archivar</button>
            <button type="button" data-focusable onClick={() => setArchiving(false)} className="btn btn-secondary h-11 px-5">Cancelar</button>
          </div>
        )}
      </Section>
    </>
  );
}

function AmbientSetting() {
  const [v, setV] = useState<AmbientMinutes>(() => getAmbientMinutes(document.documentElement.classList.contains('tv')));
  return (
    <label className="block max-w-sm text-caption text-ink-300">Modo Ambiente (fondos cinematográficos al estar inactivo)
      <select data-focusable value={String(v)} onChange={(e) => { const n = Number(e.target.value) as AmbientMinutes; setV(n); setAmbientMinutes(n); }}
        className="mt-1 block w-full rounded-md border border-white/15 bg-ink-800 px-3 py-2 text-base text-white">
        {AMBIENT_OPTIONS.map((m) => <option key={m} value={m}>{m === 0 ? 'Desactivado' : `Tras ${m} min`}</option>)}
      </select>
    </label>
  );
}

function PrefSelect({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="text-caption text-ink-300">{label}
      <select data-focusable value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 block w-full rounded-md border border-white/15 bg-ink-800 px-3 py-2 text-base text-white">
        {LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}
function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" data-focusable role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex items-center justify-between gap-3 rounded-md bg-white/[0.06] px-3 py-2 text-left text-caption text-ink-200 hover:bg-white/10">
      {label}
      <span className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${on ? 'bg-flix' : 'bg-white/20'}`}><span className={`block h-5 w-5 rounded-full bg-white transition-transform ${on ? 'translate-x-5' : ''}`} /></span>
    </button>
  );
}

/** Migración opcional e idempotente de los favoritos/progreso de ESTE navegador al perfil activo. Nunca borra los datos locales. */
function LocalImport() {
  const { profile } = useProfileStore();
  const favs = legacyFavorites();
  const prog = Object.values(legacyProgress());
  const [sum, setSum] = useState<ImportSummary | null>(null);
  const [done, setDone] = useState<ImportSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const payload = useCallback(() => ({
    favorites: favs,
    progress: prog.map((e) => ({ episodeId: e.episodeId, position: e.position, duration: e.duration, completed: e.completed, updatedAt: e.updatedAt })),
  }), [favs, prog]);
  if (!favs.length && !prog.length) return null;
  const review = async () => { setBusy(true); setErr(null); try { setSum(await importLocalData(payload(), true)); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } };
  const apply = async () => { setBusy(true); setErr(null); try { setDone(await importLocalData(payload(), false)); setSum(null); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } };
  return (
    <Section title="Datos de este navegador">
      <p className="mb-3 text-ink-300">Este navegador tiene {favs.length} favoritos y progreso de {prog.length} episodios guardados localmente. Puedes importarlos al perfil <strong>{profile?.name}</strong>. No se borra nada de este navegador y repetir la importación no duplica nada.</p>
      {!sum && !done && <button type="button" data-focusable disabled={busy} onClick={() => void review()} className="btn btn-secondary h-11 px-5">Revisar qué se importaría</button>}
      {sum && (
        <div className="rounded-card bg-white/[0.06] p-4 text-caption">
          {sum.alreadyImported && <p className="mb-2 text-amber-300">Ya importaste estos datos antes; solo se aplicará lo que sea más reciente.</p>}
          <p>Favoritos: {sum.favorites.new} nuevos · {sum.favorites.existing} ya estaban · {sum.favorites.unknown} no existen en la biblioteca</p>
          <p>Progreso: {sum.progress.new} nuevos · {sum.progress.newer} más recientes que el servidor · {sum.progress.keepServer} se conserva el del servidor · {sum.progress.unknown} no existen</p>
          <div className="mt-3 flex gap-2">
            <button type="button" data-focusable disabled={busy} onClick={() => void apply()} className="btn btn-brand h-10 px-5">Importar a «{profile?.name}»</button>
            <button type="button" data-focusable onClick={() => setSum(null)} className="btn btn-secondary h-10 px-5">Cancelar</button>
          </div>
        </div>
      )}
      {done && <p role="status" className="text-emerald-300">Importado: {done.favorites.new} favoritos y {done.progress.new + done.progress.newer} episodios. Tus datos locales siguen intactos.</p>}
      <p role="alert" className="mt-2 text-caption text-rose-300">{err ?? ''}</p>
    </Section>
  );
}

function History() {
  const [items, setItems] = useState<HistoryDto[] | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void loadHistory().then(setItems).catch((e) => setErr(errMsg(e))); }, []);
  return (
    <Section title="Historial">
      {err && <p className="text-rose-300">{err}</p>}
      {items && !items.length && <p className="text-ink-400">Todavía no hay reproducciones en este perfil.</p>}
      <ul className="space-y-2">
        {items?.slice(0, 30).map((h) => (
          <li key={h.id} className="flex flex-wrap items-center gap-3 rounded-md bg-white/[0.05] px-3 py-2">
            <PlayLink to={`/watch/${h.episodeId}`} data-focusable className="min-w-0 flex-1 rounded">
              <p className="truncate font-semibold">{h.seriesName} · {h.season === 0 ? `Especial ${h.number}` : `T${h.season} E${h.number}`}</p>
              <p className="text-micro text-ink-400">{timeAgo(h.lastAt)} · visto {formatTime(h.watchedSeconds)}{h.completed ? ' · completado' : ' · en curso'}</p>
            </PlayLink>
            {confirm === h.id ? (
              <>
                <button type="button" data-focusable onClick={() => void deleteHistoryEntry(h.id).then(() => { setItems((l) => l?.filter((x) => x.id !== h.id) ?? null); setConfirm(null); })} className="btn btn-brand h-9 px-4 text-sm">Confirmar</button>
                <button type="button" data-focusable onClick={() => setConfirm(null)} className="btn btn-secondary h-9 px-4 text-sm">No</button>
              </>
            ) : (
              <button type="button" data-focusable onClick={() => setConfirm(h.id)} className="btn btn-quiet h-9 px-4 text-sm">Eliminar</button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-micro text-ink-500">El tiempo visto excluye pausas y saltos. Eliminar del historial no cambia tu progreso ni tus favoritos.</p>
    </Section>
  );
}
