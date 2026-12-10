// Opened from the reset email: /reset-password?token=... - choose a new password.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { resetPassword } from '../services/authService';
import { errorMessage } from '../services/api';
import Alert from '../components/Alert';
import Icon from '../components/Icon';
import AuthShell, { AuthField } from '../components/AuthShell';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const onChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  const tooShort = form.password.length > 0 && form.password.length < 8;
  const mismatch = form.confirm.length > 0 && form.confirm !== form.password;

  const onSubmit = async (e) => {
    e.preventDefault();
    if (tooShort || mismatch) return;
    setError(null);
    setBusy(true);
    try {
      const { message } = await resetPassword({ token, password: form.password });
      setDone(message);
    } catch (err) {
      setError(errorMessage(err, 'Could not change the password.'));
    } finally {
      setBusy(false);
    }
  };

  const eye = (
    <button type="button" className="auth2-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}>
      <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
    </button>
  );

  return (
    <AuthShell>
      <form className="auth2-card" onSubmit={onSubmit} noValidate>
        <header className="auth2-head">
          <h1>Choose a new password</h1>
          <p>At least 8 characters.</p>
        </header>
        {!token && (
          <Alert tone="error">
            This link is incomplete. Open the link from the email again, or <Link to="/forgot-password">ask for a new one</Link>.
          </Alert>
        )}
        <Alert tone="error">{error}</Alert>
        {done ? (
          <>
            <Alert tone="success">{done}</Alert>
            <Link to="/login" className="auth2-submit auth2-submit-link">
              Log in
            </Link>
          </>
        ) : (
          <>
            <AuthField
              icon="lock"
              label="New password"
              name="password"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={form.password}
              onChange={onChange}
              error={tooShort ? 'At least 8 characters' : null}
              right={eye}
              required
            />
            <AuthField
              icon="lock"
              label="Repeat the new password"
              name="confirm"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="The same password again"
              value={form.confirm}
              onChange={onChange}
              error={mismatch ? 'The passwords do not match' : null}
              required
            />
            <button className="auth2-submit" disabled={busy || !token || !form.password || !form.confirm || tooShort || mismatch}>
              {busy ? 'Saving…' : 'Save new password'}
            </button>
          </>
        )}
        {error && (
          <p className="auth2-switch">
            Link expired? <Link to="/forgot-password">Send a new one</Link>
          </p>
        )}
      </form>
    </AuthShell>
  );
}
