// Phone bottom bar ("expanding tab" style: icons, the active tab grows into a pill with its name)
// plus its "More" sheet. Used by the app layout and by the Earth screen, so both look the same.
// Hidden on desktop by CSS (global.css shows .bottom-nav only on phones).
import { useEffect, useState } from 'react';
import { NavLink, useNavigate, useLocation as useRouterLocation } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useMapProvider } from '../hooks/ProviderContext';
import { currentTheme, setTheme } from '../theme';
import { MOBILE, MORE_EXTRA, NAV, SECONDARY, STATUS_TEXT } from '../layouts/navItems';
import Icon from './Icon';

// More sheet tiles: one colour each (icon tile tint)
const TILE_COLOR = {
  Overview: '#2563eb',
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
    online
      ? navigate('/', { state: { openExplore: Date.now() } })
      : navigate('/map', { state: { openDirections: true, offlineStart: { at: Date.now() } } });
  const visible = (item) => !(item.online && offline) && !(item.onlyWhenOpen && pathname !== item.to);
  const chooseTheme = (next) => {
    setTheme(next);
    setThemeState(next);
  };

  const items = MOBILE.filter(visible);
  const tab = (item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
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
              {[...NAV.filter((n) => !MOBILE.some((m) => m.to === n.to) && n.to !== '/dashboard'), ...SECONDARY].filter(visible).map((item) => (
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
