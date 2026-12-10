// Settings: the everyday choices, each one applied at once and kept on this device.
//   Appearance   - light / dark
//   Text size    - small / medium / large (the interface typography preset)
//   Offline mode - use only what is stored on this device
//   Street map   - Inner Map Offline (downloadable) or Inner Map Online
// plus the app version.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { currentTheme, setTheme } from '../theme';
import { useTypography } from '../hooks/TypographyContext';
import { useMapProvider } from '../hooks/ProviderContext';
import { isOfflineMode, setOfflineMode, subscribe } from '../offline/connectivity';

const TEXT_SIZES = [
  { id: 'xs', label: 'Small' },
  { id: 'md', label: 'Medium' },
  { id: 'lg', label: 'Large' },
];

function Choice({ options, value, onChange, label }) {
  return (
    <div className="set-choice" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.icon && <Icon name={o.icon} size={15} />}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function Row({ icon, color, title, note, children }) {
  return (
    <div className="set-row">
      <span className="set-ico" style={{ '--c': color }} aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <span className="set-text">
        <strong>{title}</strong>
        {note && <small>{note}</small>}
      </span>
      {children && <span className="set-control">{children}</span>}
    </div>
  );
}

export default function SettingsPage() {
  const [theme, setThemeState] = useState(currentTheme);
  const [offline, setOffline] = useState(isOfflineMode);
  const { settings: t, update } = useTypography();
  const { provider, providers, setProviderId } = useMapProvider();

  useEffect(() => subscribe(() => setOffline(isOfflineMode())), []);

  // older presets map onto the nearest of the three
  const textSize = TEXT_SIZES.some((s) => s.id === t.sizePreset) ? t.sizePreset : t.sizePreset === 'sm' ? 'xs' : t.sizePreset === 'xl' ? 'lg' : 'md';
  const maps = providers.filter((p) => p.id === 'local-vector' || p.id === 'osm-standard');

  return (
    <div className="page page-settings set-page">
      <header className="set-head">
        <span className="set-head-ico" aria-hidden="true">
          <Icon name="settings" size={22} />
        </span>
        <div>
          <h1>Settings</h1>
          <p>Changes apply at once and are kept on this device.</p>
        </div>
      </header>

      <section className="set-card" aria-label="Display">
        <h2>Display</h2>
        <Row icon={theme === 'dark' ? 'moon' : 'sun'} color="#f59e0b" title="Appearance">
          <Choice
            label="Appearance"
            value={theme}
            onChange={(v) => {
              setTheme(v);
              setThemeState(v);
            }}
            options={[
              { id: 'light', label: 'Light', icon: 'sun' },
              { id: 'dark', label: 'Dark', icon: 'moon' },
            ]}
          />
        </Row>
        <Row icon="text" color="#7c3aed" title="Text size">
          <Choice label="Text size" value={textSize} onChange={(v) => update((p) => ({ ...p, sizePreset: v }))} options={TEXT_SIZES} />
        </Row>
      </section>

      <section className="set-card" aria-label="Maps">
        <h2>Maps</h2>
        <Row icon="wifi" color="#16a34a" title="Offline mode" note="Use only the maps and data saved on this device">
          <button
            type="button"
            role="switch"
            aria-checked={offline}
            aria-label="Offline mode"
            className={`set-switch ${offline ? 'on' : ''}`}
            onClick={() => setOfflineMode(!offline)}
          >
            <span />
          </button>
        </Row>
        {maps.length > 1 && (
          <Row icon="map" color="#2563eb" title="Street map" note="Offline can be downloaded; Online needs internet">
            <Choice
              label="Street map"
              value={provider.id}
              onChange={setProviderId}
              options={maps.map((p) => ({ id: p.id, label: p.id === 'local-vector' ? 'Offline' : 'Online' }))}
            />
          </Row>
        )}
      </section>

      <section className="set-card" aria-label="About">
        <h2>About</h2>
        <Row icon="info" color="#0891b2" title="InnerMap" note={`Version ${__APP_VERSION__}`} />
        <Link to="/privacy-policy" className="set-row set-link">
          <span className="set-ico" style={{ '--c': '#16a34a' }} aria-hidden="true">
            <Icon name="shield" size={18} />
          </span>
          <span className="set-text">
            <strong>Privacy policy</strong>
          </span>
          <Icon name="chevron" size={16} className="set-chev" />
        </Link>
      </section>
    </div>
  );
}
