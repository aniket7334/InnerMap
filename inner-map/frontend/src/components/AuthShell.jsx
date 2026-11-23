// Premium layout for Log in / Create account: a brand panel (what Inner Map does) beside the form.
// On phones the brand panel becomes a short banner above the form.
import Icon from './Icon';

const POINTS = [
  { icon: 'layers', title: 'Maps that work offline', text: 'Download a city once and use it with no internet.' },
  { icon: 'navigation', title: 'Turn-by-turn on the device', text: 'Directions and voice guidance from downloaded road data.' },
  { icon: 'globe', title: 'A 3D Earth to explore', text: 'Search places, weather and nearby spots worldwide.' },
];

export default function AuthShell({ children }) {
  return (
    <main className="auth2">
      <aside className="auth2-brand" aria-label="About Inner Map">
        <div className="auth2-orb" aria-hidden="true" />
        <div className="auth2-brand-inner">
          <div className="auth2-logo">
            <img src="/icons/icon.svg" alt="" width="40" height="40" />
            <span>
              Inner<strong>Map</strong>
            </span>
          </div>
          <h2>Find your way, even without signal.</h2>
          <ul className="auth2-points">
            {POINTS.map((p) => (
              <li key={p.title}>
                <span className="auth2-point-icon">
                  <Icon name={p.icon} size={18} />
                </span>
                <span>
                  <strong>{p.title}</strong>
                  <small>{p.text}</small>
                </span>
              </li>
            ))}
          </ul>
          <p className="auth2-foot">Map data © OpenStreetMap contributors</p>
        </div>
      </aside>
      <section className="auth2-main">{children}</section>
    </main>
  );
}

/** A form field with an icon, label, optional show/hide for passwords, and an error line. */
export function AuthField({ icon, label, error, right, ...input }) {
  return (
    <label className={`auth2-field ${error ? 'has-error' : ''}`}>
      <span className="auth2-label">{label}</span>
      <span className="auth2-input">
        <Icon name={icon} size={18} />
        <input {...input} aria-invalid={Boolean(error)} />
        {right}
      </span>
      {error && <small className="auth2-error">{error}</small>}
    </label>
  );
}
