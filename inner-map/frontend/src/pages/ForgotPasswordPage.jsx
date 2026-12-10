// "Forgot password?": asks for the email and the server sends a reset link (1 hour).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { forgotPassword } from '../services/authService';
import { errorMessage } from '../services/api';
import { useConnectivity } from '../hooks/ConnectivityContext';
import Alert from '../components/Alert';
import AuthShell, { AuthField } from '../components/AuthShell';

export default function ForgotPasswordPage() {
  const { status } = useConnectivity();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { message } = await forgotPassword(email.trim());
      setSent(message);
    } catch (err) {
      setError(errorMessage(err, 'Could not send the email. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <form className="auth2-card" onSubmit={onSubmit} noValidate>
        <header className="auth2-head">
          <h1>Forgot password?</h1>
          <p>Enter your account email and we will send you a link to choose a new password.</p>
        </header>
        {status === 'offline' && <Alert tone="warning">You are offline. Resetting a password needs a connection.</Alert>}
        <Alert tone="error">{error}</Alert>
        {sent ? (
          <>
            <Alert tone="success">{sent}</Alert>
            <p className="auth2-note">Check your inbox (and the spam folder). The link works for 1 hour.</p>
          </>
        ) : (
          <>
            <AuthField icon="mail" label="Email" name="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <button className="auth2-submit" disabled={busy || !email.trim()}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
          </>
        )}
        <p className="auth2-switch">
          Remembered it? <Link to="/login">Back to log in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
