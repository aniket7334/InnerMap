// Settings: the text and font options were removed (the app uses its default typography, plus
// what was already saved on this device). The page stays so the More menu link still works.
import Icon from '../components/Icon';

export default function SettingsPage() {
  return (
    <div className="page page-settings settings-empty">
      <div className="settings-empty-card">
        <span className="settings-empty-icon" aria-hidden="true">
          <Icon name="settings" size={26} />
        </span>
        <h1>Settings</h1>
        <p>There is nothing to set here right now.</p>
      </div>
    </div>
  );
}
