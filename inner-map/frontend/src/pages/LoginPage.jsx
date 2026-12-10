import { useCallback, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { errorMessage } from '../services/api';
import Alert from '../components/Alert';
import Icon from '../components/Icon';
import AuthShell, { AuthField } from '../components/AuthShell';
import GoogleSignIn from '../components/GoogleSignIn';

export default function LoginPage() {
  const { login, loginWithGoogle, isAuthenticated } = useAuth();
  const { status } = useConnectivity();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [show, setShow] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const onGoogleError = useCallback((m) => setError(m), []);

  if (isAuthenticated) return <Navigate to="/" replace />;

  const onChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  const done = () => navigate(location.state?.from || '/', { replace: true });

  const onSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(form);
      done();
    } catch (err) {
      setError(errorMessage(err, 'Login failed'));
    } finally {
      setBusy(false);
    }
  };

  const onGoogle = async (credential) => {
    setError(null);
    setBusy(true);
    try {
      await loginWithGoogle(credential);
      done();
    } catch (err) {
      setError(errorMessage(err, 'Google sign-in failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <form className="auth2-card" onSubmit={onSubmit} noValidate>
        <header className="auth2-head">
          <h1>Welcome back</h1>
          <p>Log in to use your maps and saved places.</p>
        </header>
        {status === 'offline' && (
          <Alert tone="warning">You are offline. Logging in needs a connection once; after that Inner Map opens offline.</Alert>
        )}
        {location.state?.notice && <Alert tone="success">{location.state.notice}</Alert>}
        <Alert tone="error">{error}</Alert>

        <GoogleSignIn mode="signin" onCredential={onGoogle} onError={onGoogleError} disabled={busy} dividerText="or log in with email" />

        <AuthField icon="mail" label="Email" name="email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={onChange} required />
        <AuthField
          icon="lock"
          label="Password"
          name="password"
          type={show ? 'text' : 'password'}
          autoComplete="current-password"
          placeholder="Your password"
          value={form.password}
          onChange={onChange}
          required
          right={
            <button type="button" className="auth2-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'}>
              <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
            </button>
          }
        />

        <Link to="/forgot-password" className="auth2-forgot">
          Forgot password?
        </Link>

        <button className="auth2-submit" disabled={busy || !form.email || !form.password}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
        <p className="auth2-switch">
          New to Inner Map? <Link to="/register">Create an account</Link>
        </p>
        <p className="auth2-legal">
          <Link to="/privacy-policy">Privacy policy</Link>
        </p>
      </form>
    </AuthShell>
  );
}
