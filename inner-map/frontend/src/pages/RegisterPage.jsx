import { useCallback, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { errorMessage } from '../services/api';
import Alert from '../components/Alert';
import Icon from '../components/Icon';
import AuthShell, { AuthField } from '../components/AuthShell';
import GoogleSignIn from '../components/GoogleSignIn';

function validate(form) {
  const errors = {};
  if (form.name.trim().length < 2) errors.name = 'Enter at least 2 characters.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) errors.email = 'Enter a valid email address.';
  if (form.password.length < 8) errors.password = 'Use at least 8 characters.';
  if (form.password.length > 72) errors.password = 'Use at most 72 characters.';
  if (form.confirm !== form.password) errors.confirm = 'Passwords do not match.';
  return errors;
}

/** 0-4: length, mixed case, a number, a symbol */
function strength(pw) {
  if (!pw) return 0;
  let s = pw.length >= 8 ? 1 : 0;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s += 1;
  if (/\d/.test(pw)) s += 1;
  if (/[^A-Za-z0-9]/.test(pw)) s += 1;
  return s;
}
const STRENGTH = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

export default function RegisterPage() {
  const { register, loginWithGoogle, isAuthenticated } = useAuth();
  const { status } = useConnectivity();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [touched, setTouched] = useState({});
  const [show, setShow] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const onGoogleError = useCallback((m) => setError(m), []);

  if (isAuthenticated) return <Navigate to="/" replace />;

  const errors = validate(form);
  const onChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  const onBlur = (e) => setTouched((t) => ({ ...t, [e.target.name]: true }));
  const err = (name) => (touched[name] ? errors[name] : null);

  const onSubmit = async (e) => {
    e.preventDefault();
    setTouched({ name: true, email: true, password: true, confirm: true });
    if (Object.keys(errors).length) return;
    setError(null);
    setBusy(true);
    try {
      await register({ name: form.name.trim(), email: form.email.trim(), password: form.password });
      navigate('/', { replace: true });
    } catch (e2) {
      setError(errorMessage(e2, 'Registration failed'));
    } finally {
      setBusy(false);
    }
  };

  const onGoogle = async (credential) => {
    setError(null);
    setBusy(true);
    try {
      await loginWithGoogle(credential);
      navigate('/', { replace: true });
    } catch (e2) {
      setError(errorMessage(e2, 'Google sign-in failed'));
    } finally {
      setBusy(false);
    }
  };

  const st = strength(form.password);
  const eye = (
    <button type="button" className="auth2-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'}>
      <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
    </button>
  );

  return (
    <AuthShell>
      <form className="auth2-card" onSubmit={onSubmit} noValidate>
        <header className="auth2-head">
          <h1>Create your account</h1>
          <p>Your saved places and downloaded-map list follow you across devices.</p>
        </header>
        {status === 'offline' && <Alert tone="warning">You are offline. Creating an account needs a connection.</Alert>}
        <Alert tone="error">{error}</Alert>

        <GoogleSignIn mode="signup" onCredential={onGoogle} onError={onGoogleError} disabled={busy} dividerText="or sign up with email" />

        <AuthField icon="user" label="Name" name="name" type="text" autoComplete="name" placeholder="Your name" value={form.name} onChange={onChange} onBlur={onBlur} error={err('name')} />
        <AuthField icon="mail" label="Email" name="email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={onChange} onBlur={onBlur} error={err('email')} />
        <AuthField
          icon="lock"
          label="Password"
          name="password"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          value={form.password}
          onChange={onChange}
          onBlur={onBlur}
          error={err('password')}
          right={eye}
        />
        {form.password && (
          <div className={`auth2-strength s${st}`} aria-live="polite">
            <span className="bars" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <small>{STRENGTH[st]}</small>
          </div>
        )}
        <AuthField
          icon="lock"
          label="Confirm password"
          name="confirm"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="Repeat the password"
          value={form.confirm}
          onChange={onChange}
          onBlur={onBlur}
          error={err('confirm')}
        />

        <button className="auth2-submit" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
        <p className="auth2-switch">
          Already registered? <Link to="/login">Log in</Link>
        </p>
        <p className="auth2-legal">
          By creating an account you agree to the <Link to="/privacy-policy">privacy policy</Link>.
        </p>
      </form>
    </AuthShell>
  );
}
