import {
  Activity, BarChart3, FastForward, HeartPulse, Boxes, Cpu, Film, Image as ImageIcon, KeyRound, LayoutDashboard, Tags, ListChecks, LogOut, Menu, MonitorPlay, ScrollText, Settings, Users, X,
} from 'lucide-react';
import { Suspense, lazy, createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Button, Card, Dot, Notice, Spinner, inputCls } from './components/ui';
import { useLive } from './hooks/useLive';
import { AdminApiError, adminFetch, onUnauthorized, setCsrf } from './services/api';
import { ago } from './services/format';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const SessionsPage = lazy(() => import('./pages/Sessions'));
const StreamingPage = lazy(() => import('./pages/Streaming'));
const ProfilesPage = lazy(() => import('./pages/Profiles'));
const SystemPage = lazy(() => import('./pages/System'));
const LibraryPage = lazy(() => import('./pages/Library'));
const ArtworkPage = lazy(() => import('./pages/Artwork'));
const TmdbBulkPage = lazy(() => import('./pages/TmdbBulk'));
const MetadataPage = lazy(() => import('./pages/Metadata'));
const MetadataEditorPage = lazy(() => import('./pages/MetadataEditor'));
const SmartSkipPage = lazy(() => import('./pages/SmartSkip'));
const JobsPage = lazy(() => import('./pages/Jobs'));
const AnalyticsPage = lazy(() => import('./pages/Analytics'));
const LogsPage = lazy(() => import('./pages/Logs'));
const SettingsPage = lazy(() => import('./pages/Settings'));

interface AuthState {
  loading: boolean;
  configured: boolean;
  authenticated: boolean;
}
const AuthCtx = createContext<{ logout: () => void } | null>(null);
const useAdminAuth = () => useContext(AuthCtx)!;

const NAV = [
  { to: '/admin', end: true, label: 'Panel', icon: LayoutDashboard },
  { to: '/admin/sessions', label: 'Sesiones', icon: MonitorPlay },
  { to: '/admin/streaming', label: 'Streaming', icon: HeartPulse },
  { to: '/admin/profiles', label: 'Perfiles', icon: Users },
  { to: '/admin/system', label: 'Sistema', icon: Cpu },
  { to: '/admin/library', label: 'Biblioteca', icon: Film },
  { to: '/admin/metadata', label: 'Metadatos', icon: Tags },
  { to: '/admin/artwork', label: 'Carátulas', icon: ImageIcon },
  { to: '/admin/smart-skip', label: 'Smart Skip', icon: FastForward },
  { to: '/admin/jobs', label: 'Trabajos', icon: ListChecks },
  { to: '/admin/analytics', label: 'Analítica', icon: BarChart3 },
  { to: '/admin/logs', label: 'Registros', icon: ScrollText },
  { to: '/admin/settings', label: 'Ajustes', icon: Settings },
] as const;

function Login({ configured, onDone }: { configured: boolean; onDone: (csrf: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await adminFetch<{ csrfToken: string }>('/auth/login', { method: 'POST', body: { password } });
      onDone(r.csrfToken);
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'Error de red');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#090d14] p-4 text-[#c8d1e0]">
      <div className="w-full max-w-sm">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-md border border-[#27334b] bg-[#101826]"><Activity className="h-5 w-5 text-[#A78BFA]" /></span>
          <div>
            <h1 className="text-[1.125rem] font-semibold text-white">NovaPlay Control Center</h1>
            <p className="text-[0.75rem] text-[#7d8aa3]">Administración local</p>
          </div>
        </div>
        <Card>
          {configured ? (
            <form onSubmit={submit} className="space-y-3">
              <label className="block text-[0.75rem] font-medium text-[#9aa7bd]" htmlFor="pw">Contraseña de administrador</label>
              <input id="pw" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputCls} w-full`} />
              {error && <Notice tone="red">{error}</Notice>}
              <Button variant="primary" type="submit" disabled={busy || password.length === 0} className="w-full"><KeyRound className="h-4 w-4" /> Entrar</Button>
              <p className="text-[0.6875rem] leading-4 text-[#7d8aa3]">NovaPlay usa HTTP dentro de tu red local: el tráfico no va cifrado de extremo a extremo. Úsalo solo en una red de confianza.</p>
            </form>
          ) : (
            <div className="space-y-3 text-[0.8125rem]">
              <Notice tone="yellow">El acceso de administrador todavía no está configurado, así que el Control Center permanece cerrado.</Notice>
              <p>En el equipo donde corre NovaPlay, ejecuta en la carpeta del proyecto:</p>
              <pre className="overflow-x-auto rounded border border-[#27334b] bg-[#0b111c] p-2.5 text-[0.75rem] text-[#dbe3f1]">npm run admin:set-password</pre>
              <p className="text-[#7d8aa3]">Te pedirá una contraseña (mín. 12 caracteres) sin mostrarla y guardará solo su hash. Después recarga esta página.</p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function ConnectionBadge() {
  const live = useLive();
  const map = {
    live: { tone: 'green', text: 'En vivo' },
    connecting: { tone: 'yellow', text: 'Conectando…' },
    reconnecting: { tone: 'yellow', text: 'Reconectando…' },
    stale: { tone: 'red', text: 'Datos obsoletos' },
  } as const;
  const m = map[live.status];
  return (
    <div className="flex items-center gap-2 text-[0.75rem] text-[#9aa7bd]" aria-live="polite">
      <Dot tone={m.tone} />
      <span>{m.text}</span>
      {live.lastUpdate && <span className="hidden text-[#7d8aa3] sm:inline">· actualizado {live.ageSeconds !== null && live.ageSeconds < 2 ? 'ahora' : ago(live.lastUpdate)}</span>}
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { logout } = useAdminAuth();
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const nav = (
    <nav className="flex flex-col gap-0.5 p-2" aria-label="Control Center">
      {NAV.map(({ to, label, icon: Icon, ...rest }) => (
        <NavLink
          key={to}
          to={to}
          end={'end' in rest}
          className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[0.8125rem] font-medium transition-colors ${isActive ? 'bg-[#7C3AED]/20 text-white' : 'text-[#9aa7bd] hover:bg-white/5 hover:text-white'}`}
        >
          <Icon className="h-4 w-4" /> {label}
        </NavLink>
      ))}
    </nav>
  );
  return (
    <div className="admin-root fixed inset-0 flex bg-[#090d14] text-[#c8d1e0]">
      <aside className="hidden w-52 shrink-0 flex-col border-r border-[#1b2436] bg-[#0b111c] lg:flex">
        <div className="flex h-12 items-center gap-2 border-b border-[#1b2436] px-3.5">
          <Boxes className="h-4 w-4 text-[#A78BFA]" />
          <span className="text-[0.8125rem] font-semibold text-white">NovaPlay <span className="text-[#7d8aa3]">Control</span></span>
        </div>
        {nav}
        <div className="mt-auto border-t border-[#1b2436] p-2">
          <a href="/" className="flex items-center gap-2 rounded-md px-2.5 py-2 text-[0.8125rem] text-[#9aa7bd] hover:bg-white/5 hover:text-white"><Film className="h-4 w-4" /> Ir a NovaPlay</a>
        </div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <aside className="relative h-full w-56 border-r border-[#1b2436] bg-[#0b111c]">
            <div className="flex h-12 items-center justify-between border-b border-[#1b2436] px-3.5">
              <span className="text-[0.8125rem] font-semibold text-white">NovaPlay Control</span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar menú" className="rounded p-1 text-[#9aa7bd] hover:bg-white/5"><X className="h-4 w-4" /></button>
            </div>
            {nav}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[#1b2436] bg-[#0b111c] px-3 sm:px-4">
          <button type="button" onClick={() => setOpen(true)} aria-label="Abrir menú" className="rounded p-1.5 text-[#9aa7bd] hover:bg-white/5 lg:hidden"><Menu className="h-5 w-5" /></button>
          <ConnectionBadge />
          <div className="flex-1" />
          <Button variant="ghost" onClick={logout}><LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Salir</span></Button>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="mx-auto w-full max-w-[1400px] p-3 sm:p-5">
            <Suspense fallback={<div className="flex justify-center py-16"><Spinner /></div>}>{children}</Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function AdminApp() {
  const [auth, setAuth] = useState<AuthState>({ loading: true, configured: true, authenticated: false });
  const navigate = useNavigate();
  const loc = useLocation();

  useEffect(() => {
    let alive = true;
    adminFetch<{ configured: boolean; authenticated: boolean; csrfToken?: string }>('/auth/status')
      .then((s) => {
        if (!alive) return;
        setCsrf(s.csrfToken ?? null);
        setAuth({ loading: false, configured: s.configured, authenticated: s.authenticated });
      })
      .catch(() => alive && setAuth({ loading: false, configured: true, authenticated: false }));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(
    () =>
      onUnauthorized(() => {
        setCsrf(null);
        setAuth((a) => ({ ...a, authenticated: false }));
      }),
    [],
  );

  const logout = useCallback(() => {
    void adminFetch('/auth/logout', { method: 'POST', body: {} }).catch(() => undefined);
    setCsrf(null);
    setAuth((a) => ({ ...a, authenticated: false }));
    navigate('/admin');
  }, [navigate]);
  const ctx = useMemo(() => ({ logout }), [logout]);

  if (auth.loading) return <div className="fixed inset-0 flex items-center justify-center bg-[#090d14]"><Spinner /></div>;
  if (!auth.authenticated) {
    return (
      <Login
        configured={auth.configured}
        onDone={(csrf) => {
          setCsrf(csrf);
          setAuth({ loading: false, configured: true, authenticated: true });
        }}
      />
    );
  }
  void loc;
  return (
    <AuthCtx.Provider value={ctx}>
      <Shell>
        <Routes>
          <Route path="/admin" element={<Dashboard />} />
          <Route path="/admin/sessions" element={<SessionsPage />} />
          <Route path="/admin/streaming" element={<StreamingPage />} />
          <Route path="/admin/profiles" element={<ProfilesPage />} />
          <Route path="/admin/system" element={<SystemPage />} />
          <Route path="/admin/library" element={<LibraryPage />} />
          <Route path="/admin/metadata" element={<MetadataPage />} />
          <Route path="/admin/metadata/:id" element={<MetadataEditorPage />} />
          <Route path="/admin/artwork" element={<ArtworkPage />} />
          <Route path="/admin/artwork-tmdb" element={<TmdbBulkPage />} />
          <Route path="/admin/artwork/:id" element={<ArtworkPage />} />
          <Route path="/admin/smart-skip" element={<SmartSkipPage />} />
          <Route path="/admin/jobs" element={<JobsPage />} />
          <Route path="/admin/analytics" element={<AnalyticsPage />} />
          <Route path="/admin/logs" element={<LogsPage />} />
          <Route path="/admin/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </Shell>
    </AuthCtx.Provider>
  );
}
