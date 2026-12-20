import { Bookmark, Clapperboard, Film, House, RefreshCw, Search, UserRound } from 'lucide-react';
import { DeviceSelector } from './connect/DeviceSelector';
import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useProfileStore } from '../state/profile';
import { Avatar } from './profiles/Avatar';
import { useLibrary } from '../state/LibraryContext';
import { Logo } from './Logo';

const NAV_ITEMS = [
  { to: '/', label: 'Inicio', end: true, icon: House },
  { to: '/series', label: 'Series', end: false, icon: Clapperboard },
  { to: '/movies', label: 'Películas', end: false, icon: Film },
  { to: '/search', label: 'Buscar', end: false, icon: Search },
  { to: '/my-list', label: 'Mi lista', end: false, icon: Bookmark },
] as const;

/** Barra superior (tablet, escritorio y TV). En móvil se reduce a logo + actualizar; la navegación pasa a la barra inferior. */
export function Navbar() {
  const { refresh, refreshing } = useLibrary();
  const [solid, setSolid] = useState(false);
  const { phase, profile } = useProfileStore();

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 16);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      data-nav
      className={`fixed inset-x-0 top-0 z-50 transition-[background-color,backdrop-filter] duration-base ${
        solid ? 'bg-ink-950/90 backdrop-blur-md' : 'bg-transparent'
      }`}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      {!solid && <div className="scrim-top pointer-events-none absolute inset-x-0 top-0 h-[7rem]" />}
      <div className="relative flex h-[4rem] items-center gap-[2.5vw] px-page md:h-[4.5rem]">
        <Link to="/" data-focusable data-focus-key="nav-logo" className="shrink-0 rounded-md text-[0.72rem] md:text-[0.8rem]" aria-label="NovaPlay — Inicio">
          <Logo />
        </Link>
        <nav className="hidden items-center gap-1 md:flex" aria-label="Principal">
          {NAV_ITEMS.filter((i) => i.to !== '/search').map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              data-focusable
              data-focus-key={`nav-${item.to}`}
              className={({ isActive }) =>
                `relative rounded-pill px-4 py-2 text-[0.95rem] font-semibold transition-colors duration-fast ${
                  isActive ? 'text-white' : 'text-ink-300 hover:text-white'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {item.label}
                  {isActive && <span className="absolute inset-x-4 -bottom-0.5 h-[2px] rounded-full bg-flix" />}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <NavLink
            to="/search"
            data-focusable
            data-focus-key="nav-/search"
            className={({ isActive }) => `btn btn-quiet btn-icon hidden md:inline-flex ${isActive ? 'text-white' : ''}`}
            aria-label="Buscar"
            title="Buscar"
          >
            <Search />
          </NavLink>
          <DeviceSelector />
          <Link
            to="/profile"
            data-focusable
            data-focus-key="nav-profile"
            className="btn btn-quiet btn-icon"
            aria-label={profile ? `Perfil: ${profile.name}` : 'Perfiles'}
            title={profile ? `Perfil: ${profile.name}` : 'Crear perfiles para sincronizar entre dispositivos'}
          >
            {phase === 'active' && profile ? <Avatar avatar={profile.avatar} color={profile.color} size={1.9} /> : <UserRound />}
          </Link>
          <button
            type="button"
            data-focusable
            data-focus-key="nav-refresh"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="btn btn-quiet btn-icon"
            aria-label={refreshing ? 'Actualizando biblioteca' : 'Actualizar biblioteca'}
            title="Buscar series nuevas en la carpeta"
          >
            <RefreshCw className={refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>
    </header>
  );
}

/** Barra de pestañas inferior (solo móvil): pulgar, safe area de iOS y objetivos táctiles de 48 px. */
export function MobileTabBar() {
  return (
    <nav
      aria-label="Principal"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/[0.06] bg-ink-950/95 backdrop-blur-md md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <ul className="grid h-[4rem] grid-cols-4">
        {NAV_ITEMS.map(({ to, label, end, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              data-focusable
              className={({ isActive }) =>
                `flex h-full flex-col items-center justify-center gap-1 text-[0.68rem] font-semibold transition-colors duration-fast ${
                  isActive ? 'text-white' : 'text-ink-400'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className="h-[1.35rem] w-[1.35rem]" strokeWidth={isActive ? 2.4 : 1.9} />
                  {label}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
