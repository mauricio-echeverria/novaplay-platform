import { MotionConfig } from 'framer-motion';
import { DestinationNotice } from './components/connect/DeviceSelector';
import { Suspense, lazy, useCallback, useEffect, useMemo } from 'react';
import { Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { MobileTabBar, Navbar } from './components/Navbar';
import { ProfileGate } from './components/profiles/ProfileGate';
import { Toast } from './components/Toast';
import { AmbientMode } from './components/AmbientMode';
import { RemoteAgent } from './components/connect/RemoteAgent';
import { ConnectPage } from './pages/ConnectPage';
import { PairTvPage } from './pages/PairTvPage';
import { RemotePage } from './pages/RemotePage';
import { applyDeviceClasses } from './lib/device';
import { recalledFocus, rememberFocus } from './lib/focusMemory';
import { focusInitial, useSpatialNavigation } from './lib/spatialNav';
import { setPage, startTelemetry } from './lib/telemetry';
import { startProfileSync, useProfileStore } from './state/profile';
import { HomePage } from './pages/HomePage';
import { MovieDetailPage } from './pages/MovieDetailPage';
import { MyListPage } from './pages/MyListPage';
import { PlayerPage } from './pages/PlayerPage';
import { SearchPage } from './pages/SearchPage';
import { SeriesDetailPage } from './pages/SeriesDetailPage';
import { ProfilePage } from './pages/ProfilePage';
import { SeriesListPage } from './pages/SeriesListPage';

/** Control Center: paquete aparte, solo se descarga al abrir /admin. */
const AdminApp = lazy(() => import('./admin/AdminApp'));

/** AppShell: navegación (superior / inferior en móvil), foco por mando, memoria de foco y movimiento. */
export default function App() {
  const location = useLocation();
  const isAdmin = location.pathname === '/admin' || location.pathname.startsWith('/admin/');
  const navigate = useNavigate();
  const navType = useNavigationType();
  const isTv = useMemo(() => applyDeviceClasses(), []);

  // Atrás: historial si existe; si se abrió una URL directa, vuelve al inicio.
  const goBack = useCallback(() => {
    if (location.pathname === '/') return;
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/');
  }, [location.pathname, navigate]);
  useSpatialNavigation(goBack, !isAdmin);

  // Perfiles: estado inicial y sincronización entre dispositivos (no aplica al Control Center).
  const { phase } = useProfileStore();
  useEffect(() => (isAdmin ? undefined : startProfileSync()), [isAdmin]);

  // Latido hacia el Control Center (no se envía desde las pantallas de administración).
  useEffect(() => (isAdmin ? undefined : startTelemetry()), [isAdmin]);
  useEffect(() => {
    if (!isAdmin) setPage(location.pathname);
  }, [isAdmin, location.pathname]);

  // Recuerda el último elemento enfocado de cada pantalla (para restaurarlo al volver).
  useEffect(() => {
    if (isAdmin) return undefined;
    const path = location.pathname;
    const onFocus = (e: FocusEvent) => rememberFocus(path, e.target as Element);
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [location.pathname, isAdmin]);

  // Cambio de pantalla: nueva → arriba del todo y foco inicial; Atrás → se recupera el foco (y con él el scroll).
  useEffect(() => {
    if (isAdmin) return undefined;
    const back = navType === 'POP';
    if (!back) window.scrollTo(0, 0);
    const key = back ? recalledFocus(location.pathname) : undefined;
    // La pantalla puede tardar en tener sus datos: se reintenta brevemente hasta encontrar el elemento.
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      const ok = focusInitial(key);
      const restored = key ? (document.activeElement as HTMLElement | null)?.dataset.focusKey === key : ok;
      if (!restored && tries++ < 15) timer = window.setTimeout(attempt, 120);
    };
    timer = window.setTimeout(attempt, 80);
    return () => window.clearTimeout(timer);
  }, [location.pathname, navType, isAdmin]);

  const isPlayer = location.pathname.startsWith('/watch/');

  if (isAdmin) {
    return (
      <Suspense fallback={<div className="fixed inset-0 bg-[#090d14]" />}>
        <AdminApp />
      </Suspense>
    );
  }

  if (phase === 'loading') return <><RemoteAgent /><div className="fixed inset-0 bg-ink-950" /></>;
  if (location.pathname === '/pair') return <PairTvPage />;
  if (phase === 'gate') return <><RemoteAgent /><ProfileGate /></>;

  return (
    <MotionConfig reducedMotion={isTv ? 'always' : 'user'} transition={{ ease: [0.2, 0.7, 0.2, 1] }}>
      <RemoteAgent />
      <DestinationNotice />
      {!isPlayer && <Navbar />}
      <div className={isPlayer ? '' : 'pb-tabbar md:pb-0'}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/series" element={<SeriesListPage />} />
          <Route path="/movies" element={<SeriesListPage kind="movies" />} />
          <Route path="/movies/:id" element={<MovieDetailPage />} />
          <Route path="/my-list" element={<MyListPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/connect" element={<ConnectPage />} />
          <Route path="/remote" element={<RemotePage />} />
          <Route path="/pair" element={<PairTvPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/series/:id" element={<SeriesDetailPage />} />
          <Route path="/watch/:episodeId" element={<PlayerPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </div>
      {!isPlayer && <MobileTabBar />}
      <Toast />
      <AmbientMode isTv={isTv} />
    </MotionConfig>
  );
}
