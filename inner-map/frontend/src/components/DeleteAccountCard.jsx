// "Delete account": used in Account -> Privacy and on the public /delete-account page.
// Deletes the account and everything saved with it on the server (type DELETE to confirm), then
// removes InnerMap's data from this device and signs out.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { deleteAccount } from '../services/authService';
import { errorMessage } from '../services/api';
import Alert from './Alert';
import Icon from './Icon';

/** Remove InnerMap's local data: the offline database and its settings (theme stays). */
async function clearDeviceData() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('innermap') && k !== 'innermap.theme')
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage unavailable */
  }
  await new Promise((resolve) => {
    try {
      const rq = indexedDB.deleteDatabase('inner-map');
      rq.onsuccess = rq.onerror = rq.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export default function DeleteAccountCard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const onDelete = async () => {
    setError(null);
    setBusy(true);
    try {
      await deleteAccount();
      await clearDeviceData();
      logout();
      navigate('/login', { replace: true, state: { notice: 'Your account and its data were deleted.' } });
      // reload so nothing from the old session stays in memory
      setTimeout(() => window.location.reload(), 50);
    } catch (err) {
      setError(errorMessage(err, 'Could not delete the account.'));
      setBusy(false);
    }
  };

  return (
    <section className="card acc-card del-card" aria-labelledby="del-title">
      <h3 className="acc-h" id="del-title">
        <span className="acc-h-ico del-ico" aria-hidden="true">
          <Icon name="trash" size={16} />
        </span>
        Delete account
      </h3>
      <p className="del-text">
        Permanently deletes <strong>{user?.email}</strong> and everything saved with it: saved places, downloaded map list,
        layers, settings and travel history backups. Offline maps on this device are removed too. This cannot be undone.
      </p>
      <Alert tone="error">{error}</Alert>
      {!open ? (
        <button type="button" className="btn btn-danger-soft del-open" onClick={() => setOpen(true)}>
          <Icon name="trash" size={15} /> Delete my account
        </button>
      ) : (
        <div className="del-confirm">
          <label className="field">
            <span>
              Type <strong>DELETE</strong> to confirm
            </span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" placeholder="DELETE" />
          </label>
          <div className="del-actions">
            <button type="button" className="btn" onClick={() => (setOpen(false), setTyped(''))} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={onDelete} disabled={busy || typed.trim() !== 'DELETE'}>
              {busy ? 'Deleting…' : 'Delete permanently'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
