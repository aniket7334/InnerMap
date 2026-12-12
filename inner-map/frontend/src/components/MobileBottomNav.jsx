// Phone bottom bar ("expanding tab" style: icons, the active tab grows into a pill with its name)
// plus its "More" sheet. Used by the app layout and by the Earth screen, so both look the same.
// Hidden on desktop by CSS (global.css shows .bottom-nav only on phones).
import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate, useLocation as useRouterLocation } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useMapProvider } from '../hooks/ProviderContext';
import { currentTheme, setTheme } from '../theme';
import { MOBILE, MORE_EXTRA, NAV, SECONDARY, STATUS_TEXT } from '../layouts/navItems';
import Icon from './Icon';
import { askSignIn } from './SignInPrompt';

// More sheet tiles: one colour each (icon tile tint)
const TILE_COLOR = {
  'Account & history': '#7c3aed',
  Settings: '#0891b2',
  Help: '#f59e0b',
  About: '#10b981',
};

export default function MobileBottomNav({ className = '' }) {
  const { user, logout } = useAuth();
  const { status } = useConnectivity();
  const { provider } = useMapProvider();
  const navigate = useNavigate();
  const { pathname } = useRouterLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [theme, setThemeState] = useState(currentTheme);

  useEffect(() => setMoreOpen(false), [pathname]);

  const offline = status === 'offline';
  // "limited" (no internet, or the server is down) counts as offline for Explore
  const online = status === 'online';
  const openExplore = () =>
    !user && !online
      ? askSignIn('Offline maps and offline directions need an account.')
      : online
      ? navigate('/', { state: { openExplore: Date.now() } })
      : navigate('/map', { state: { openDirections: true, offlineStart: { at: Date.now() } } });
  const visible = (item) => !(item.online && offline) && !(item.onlyWhenOpen && pathname !== item.to);
  const chooseTheme = (next) => {
    setTheme(next);
    setThemeState(next);
  };

  const items = MOBILE.filter(visible);

  // Swipe left / right to go to the next / previous tab: Earth → Download → Offline → More.
  // Not where a swipe already means something (the maps and the globe pan, inputs, sideways
  // scrolling rows, open dialogs and panels) - there, swipe on the bottom bar instead.
  // The screen edges are left to Android's back gesture.
  const swipeState = useRef({});
  swipeState.current = { items, pathname, moreOpen, navigate, user };
  useEffect(() => {
    const phone = window.matchMedia?.('(max-width: 820px)');
    let start = null;
    const blocked = (el) => {
      if (el.closest?.('.bottom-nav, .more-sheet')) return false;
      if (el.closest?.('input, textarea, select, canvas, .leaflet-container, .cesium-widget, .route-panel, .earth-explore-wrap, .confirm-backdrop, .sheet-backdrop, [role="dialog"], [data-no-swipe]')) return true;
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const ox = getComputedStyle(n).overflowX;
        if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 2) return true;
      }
      return false;
    };
    const onStart = (e) => {
      start = null;
      if (!phone?.matches || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX < 24 || t.clientX > window.innerWidth - 24 || blocked(e.target)) return;
      start = { x: t.clientX, y: t.clientY, at: Date.now() };
    };
    const onEnd = (e) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      const quick = Date.now() - start.at < 700;
      start = null;
      if (!quick || Math.abs(dx) < 70 || Math.abs(dx) < 2 * Math.abs(dy)) return;
      const s = swipeState.current;
      // on the More sheet a swipe right just closes it (back to the tab it was opened on)
      if (s.moreOpen) {
        if (dx > 0) setMoreOpen(false);
        return;
      }
      const stops = [...s.items.map((i) => i.to), 'more'];
      const here = s.pathname === '/map' ? '/my-maps' : s.pathname;
      const at = stops.indexOf(here);
      if (at < 0) return;
      const next = stops[at + (dx < 0 ? 1 : -1)];
      if (!next) return;
      if (next === 'more') setMoreOpen(true);
      else if (!s.user && next !== '/') askSignIn('Offline maps and downloads need an account.');
      else s.navigate(next);
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
    };
  }, []);

  const tab = (item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      // signed out: only the Earth works without an account; the others ask to sign in
      onClick={(e) => {
        if (user || item.to === '/') return;
        e.preventDefault();
        askSignIn(`${item.label} needs an account. Sign in to download maps and use them offline.`);
      }}
      // the 2D map is the offline map: its tab is Offline. While More is open, only More is lit.
      className={({ isActive }) => `bottom-item ${!moreOpen && (isActive || (item.to === '/my-maps' && pathname === '/map')) ? 'active' : ''}`}
    >
      <Icon name={item.icon} size={20} />
      <span>{item.label}</span>
    </NavLink>
  );

  return (
    <>
      <nav className={`bottom-nav ${className}`} aria-label="Main">
        {/* Earth, Places | centre button | Offline, More. Each half spreads its tabs evenly, so the
            centre button stays in the middle whichever tab is open (the open one is wider). */}
        <div className="bottom-half">{items.slice(0, 2).map(tab)}</div>
        <span className="bottom-slot" aria-hidden="true" />
        <div className="bottom-half">
          {items.slice(2).map(tab)}
          <button type="button" className={`bottom-item ${moreOpen ? 'active' : ''}`} onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}>
            <Icon name="menu" size={20} />
            <span>More</span>
          </button>
        </div>
        {/* raised round gradient button: Explore. Online it opens the Earth Explore sheet (weather,
            nearby places, directions and navigation); with no internet it opens the 2D map on your
            downloaded area with Directions (offline search, nearby places and routing). */}
        <button
          type="button"
          className={`bottom-fab ${online ? 'is-online' : 'is-offline'}`}
          onClick={openExplore}
          aria-label={online ? 'Explore (online)' : 'Explore offline: downloaded maps'}
          title={online ? 'Explore' : 'Explore offline'}
        >
          <Icon name="compass" size={28} />
          <span className="bottom-fab-badge" aria-hidden="true">
            {online ? null : <Icon name="wifiOff" size={11} />}
          </span>
        </button>
      </nav>

      {moreOpen && (
        <>
          <div className="sheet-backdrop" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div className="more-sheet more-premium" role="dialog" aria-label="More">
            <span className="sheet-handle" aria-hidden="true" />
            <button type="button" className="more-close" onClick={() => setMoreOpen(false)} aria-label="Close">
              <Icon name="close" size={18} />
            </button>

            {/* top card: who, connection, map, and light / dark */}
            <div className="more-top">
              <div className="more-who">
                <span className="more-avatar" aria-hidden="true">{(user?.name || 'G').trim().charAt(0).toUpperCase()}</span>
                <span className="more-who-text">
                  <strong>{user?.name || 'Guest'}</strong>
                  <small>
                    <span className={`more-conn conn-${status}`}><span className="dot" /> {STATUS_TEXT[status]}</span>
                    <span className="more-map">· {provider.label}</span>
                  </small>
                </span>
              </div>
              <div className="more-theme" role="radiogroup" aria-label="Appearance">
                {[
                  ['light', 'sun', 'Light'],
                  ['dark', 'moon', 'Dark'],
                ].map(([id, icon, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={theme === id} className={theme === id ? 'on' : ''} onClick={() => chooseTheme(id)}>
                    <Icon name={icon} size={16} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="more-grid">
              {[...NAV.filter((n) => !MOBILE.some((m) => m.to === n.to)), ...SECONDARY].filter(visible).map((item) => (
                <NavLink key={item.label} to={item.to} state={item.state} className="more-tile" style={{ '--c': TILE_COLOR[item.label] || '#4f46e5' }}>
                  <span className="more-tile-icon"><Icon name={item.icon} size={20} /></span>
                  <span>{item.label === 'Account & history' ? 'Account' : item.label}</span>
                </NavLink>
              ))}
              {MORE_EXTRA.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="more-tile"
                  style={{ '--c': TILE_COLOR[item.label] || '#4f46e5' }}
                  onClick={() => {
                    setMoreOpen(false);
                    navigate(item.to, { state: { ...item.state, at: Date.now() } });
                  }}
                >
                  <span className="more-tile-icon"><Icon name={item.icon} size={20} /></span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            {user && (
              <button
                type="button"
                className="more-logout"
                onClick={() => {
                  logout();
                  navigate('/login');
                }}
              >
                <Icon name="logout" size={17} />
                <span>Log out</span>
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
