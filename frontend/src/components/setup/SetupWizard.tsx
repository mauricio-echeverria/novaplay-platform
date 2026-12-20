import { useState, type FormEvent } from 'react';
import { Avatar, AVATAR_KEYS, PROFILE_COLORS } from '../profiles/Avatar';
import { createAdminAccount, createFirstProfile, getSetupStatus, scanLibrary, type SetupStatus } from '../../lib/setup';

const MIN_PASSWORD = 12;
const STEPS = ['Bienvenida', 'Acceso', 'Perfil', 'Biblioteca', 'Acceso desde otros dispositivos'] as const;

const btn = 'rounded-full bg-violet-600 px-6 py-3 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50';
const ghost = 'rounded-full border border-white/15 px-6 py-3 font-medium text-white/80 transition hover:bg-white/10';
const input = 'w-full rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-white outline-none focus:border-violet-400';

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">{children}</div>;
}

function Check({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-3 py-2">
      <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs ${ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
        {ok ? '✓' : '!'}
      </span>
      <span>
        <span className="font-medium">{label}</span>
        {detail && <span className="block text-sm text-white/55">{detail}</span>}
      </span>
    </li>
  );
}

/** Asistente de primera instalación: solo se muestra con base y biblioteca vacías (ver backend routes/setup.ts). */
export function SetupWizard({ initial }: { initial: SetupStatus }) {
  const [status, setStatus] = useState<SetupStatus>(initial);
  const [step, setStep] = useState(0);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string>(AVATAR_KEYS[0]!);
  const [color, setColor] = useState<string>(PROFILE_COLORS[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState<{ series: number; movies: number } | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveAdmin = (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`);
    if (password !== again) return setError('Las contraseñas no coinciden.');
    void run(async () => {
      await createAdminAccount(password);
      setPassword('');
      setAgain('');
      setStatus(await getSetupStatus());
      setStep(2);
    });
  };

  const saveProfile = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Escribe un nombre para el perfil.');
    void run(async () => {
      await createFirstProfile(name.trim(), avatar, color);
      setStep(3);
    });
  };

  const doScan = () =>
    void run(async () => {
      const res = await scanLibrary();
      setScanned({ series: res.stats.seriesCount, movies: res.stats.movieCount });
      setStatus(await getSetupStatus());
    });

  const adminDone = status.adminConfigured === true;
  const catalog = scanned ?? status.catalog ?? { series: 0, movies: 0 };

  return (
    <main className="min-h-screen bg-[#0b0b10] px-6 py-10 text-white">
      <div className="mx-auto max-w-2xl">
        <header className="mb-8 flex items-center justify-between">
          <span className="font-display text-2xl tracking-wide">NOVA<span className="text-violet-400">PLAY</span></span>
          <span className="text-sm text-white/50">Paso {step + 1} de {STEPS.length}</span>
        </header>
        <div className="mb-8 h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full bg-violet-500 transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>

        {step === 0 && (
          <section className="space-y-6">
            <h1 className="text-3xl font-semibold">Bienvenido a NovaPlay</h1>
            <p className="text-white/70">
              Vamos a dejar tu servidor listo en unos minutos: acceso de administrador, un primer perfil y tu biblioteca.
              Todo funciona sin Internet; TMDB es opcional.
            </p>
            <Card>
              <ul className="divide-y divide-white/10">
                <Check ok={status.ffmpegAvailable === true} label="FFmpeg" detail={status.ffmpegAvailable ? 'Miniaturas y datos técnicos disponibles.' : 'No encontrado: sin miniaturas ni transcodificación. Instálalo y reinicia el servidor.'} />
                <Check ok={status.mediaRootExists === true} label="Carpeta de series" detail={status.mediaRoot ? `${status.mediaRoot}${status.mediaRootExists ? '' : ' (no existe todavía)'}` : undefined} />
                <Check ok={status.moviesRootExists === true} label="Carpeta de películas" detail={status.moviesRoot ? `${status.moviesRoot}${status.moviesRootExists ? '' : ' (no existe todavía)'}` : undefined} />
                <Check ok={status.tmdbConfigured === true} label="TMDB (opcional)" detail={status.tmdbConfigured ? 'Configurado para descargar carátulas.' : 'No configurado: NovaPlay usará carátulas locales. Ver docs/CONFIGURATION.md.'} />
              </ul>
            </Card>
            <Card>
              <p className="mb-3 font-medium">Cómo añadir contenido</p>
              <pre className="overflow-x-auto rounded-xl bg-black/40 p-4 text-sm text-white/75">{`media/serie/Mi serie/Season 01/S01E01.mp4
media/peliculas/Mi película (2024)/pelicula.mp4`}</pre>
              <p className="mt-3 text-sm text-white/55">Puedes copiar los archivos ahora o después. El paso 4 escanea la biblioteca.</p>
            </Card>
            <div className="flex justify-end">
              <button className={btn} onClick={() => setStep(adminDone ? 2 : 1)}>Empezar</button>
            </div>
          </section>
        )}

        {step === 1 && (
          <form className="space-y-6" onSubmit={saveAdmin}>
            <h1 className="text-3xl font-semibold">Acceso de administrador</h1>
            <p className="text-white/70">
              Protege el Control Center (<code>/admin</code>): biblioteca, metadatos, carátulas y copias de seguridad.
              La contraseña se guarda solo como hash. Debe tener al menos {MIN_PASSWORD} caracteres.
            </p>
            <Card>
              <div className="space-y-4">
                <input className={input} type="password" autoComplete="new-password" placeholder="Contraseña" value={password} onChange={(e) => setPassword(e.target.value)} />
                <input className={input} type="password" autoComplete="new-password" placeholder="Repítela" value={again} onChange={(e) => setAgain(e.target.value)} />
              </div>
            </Card>
            {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
            <div className="flex justify-between">
              <button type="button" className={ghost} onClick={() => setStep(0)}>Atrás</button>
              <button className={btn} disabled={busy}>{busy ? 'Guardando…' : 'Crear acceso'}</button>
            </div>
          </form>
        )}

        {step === 2 && (
          <form className="space-y-6" onSubmit={saveProfile}>
            <h1 className="text-3xl font-semibold">Primer perfil</h1>
            <p className="text-white/70">Los perfiles separan favoritos y progreso. Elegir un perfil no es iniciar sesión.</p>
            <Card>
              <div className="space-y-5">
                <input className={input} placeholder="Nombre (p. ej. Salón)" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
                <div className="flex items-center gap-4">
                  <Avatar avatar={avatar} color={color} size={5} />
                  <div className="flex flex-wrap gap-2">
                    {AVATAR_KEYS.map((k) => (
                      <button type="button" key={k} onClick={() => setAvatar(k)} className={`rounded-lg px-2 py-1 text-xs ${avatar === k ? 'bg-white/20' : 'bg-white/5 text-white/60'}`}>{k}</button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {PROFILE_COLORS.map((c) => (
                    <button type="button" key={c} aria-label={`Color ${c}`} onClick={() => setColor(c)} className={`h-7 w-7 rounded-full ring-offset-2 ring-offset-[#0b0b10] ${color === c ? 'ring-2 ring-white' : ''}`} style={{ background: c }} />
                  ))}
                </div>
              </div>
            </Card>
            {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
            <div className="flex justify-between">
              <button type="button" className={ghost} onClick={() => setStep(adminDone ? 0 : 1)}>Atrás</button>
              <button className={btn} disabled={busy}>{busy ? 'Creando…' : 'Crear perfil'}</button>
            </div>
          </form>
        )}

        {step === 3 && (
          <section className="space-y-6">
            <h1 className="text-3xl font-semibold">Biblioteca</h1>
            <p className="text-white/70">
              NovaPlay lee las carpetas configuradas en <code>.env</code> (<code>MEDIA_ROOT</code>, <code>MOVIES_ROOT</code>) y nunca modifica tus archivos.
              Si cambias de carpeta, edita <code>.env</code> y reinicia el servidor.
            </p>
            <Card>
              <p className="text-lg">Series: <strong>{catalog.series}</strong> · Películas: <strong>{catalog.movies}</strong></p>
              <p className="mt-2 text-sm text-white/55">
                {catalog.series + catalog.movies === 0 ? 'Todavía no hay contenido. Copia tus archivos y escanea de nuevo.' : 'Biblioteca lista.'}
              </p>
            </Card>
            {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
            <div className="flex flex-wrap justify-between gap-3">
              <button type="button" className={ghost} onClick={() => setStep(2)}>Atrás</button>
              <div className="flex gap-3">
                <button type="button" className={ghost} onClick={doScan} disabled={busy}>{busy ? 'Escaneando…' : 'Escanear biblioteca'}</button>
                <button type="button" className={btn} onClick={() => setStep(4)}>Continuar</button>
              </div>
            </div>
          </section>
        )}

        {step === 4 && (
          <section className="space-y-6">
            <h1 className="text-3xl font-semibold">Todo listo</h1>
            <p className="text-white/70">Abre NovaPlay desde otros dispositivos de tu red con una de estas direcciones:</p>
            <Card>
              <ul className="space-y-2 font-mono text-sm">
                {(status.urls ?? [`http://localhost:${status.port ?? 3000}`]).map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
              <p className="mt-4 text-sm text-white/55">
                La dirección <code>localhost</code> solo funciona en este equipo. Para la Smart TV, usa la dirección de la red local.
                No expongas NovaPlay a Internet.
              </p>
            </Card>
            <div className="flex justify-end">
              <button className={btn} onClick={() => window.location.assign('/')}>Abrir NovaPlay</button>
            </div>
          </section>
        )}

        <nav className="mt-10 text-xs text-white/35" aria-label="Pasos">
          {STEPS.map((s, i) => (
            <span key={s} className={`mr-3 ${i === step ? 'text-white/70' : ''}`}>{s}</span>
          ))}
        </nav>
      </div>
    </main>
  );
}
