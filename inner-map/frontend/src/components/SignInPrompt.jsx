// Small "Sign in" popup for visitors who are not signed in: opened when they tap something that
// needs an account (offline mode, offline maps, downloads, saved places), instead of leaving the
// screen they are on. Anywhere: askSignIn('Offline maps need an account') opens it.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from './Icon';
import '../styles/signin-prompt.css';

const EVENT = 'innermap:ask-signin';

/** Opens the sign-in popup with a short reason (one line). */
export function askSignIn(reason) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { reason } }));
}

export default function SignInPrompt() {
  const [reason, setReason] = useState(null);
  useEffect(() => {
    const open = (e) => setReason(e.detail?.reason || 'Sign in to use this.');
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, []);
  if (!reason) return null;
  const close = () => setReason(null);
  return (
    <>
      <div className="sip-backdrop" onClick={close} aria-hidden="true" />
      <div className="sip" role="dialog" aria-label="Sign in">
        <button type="button" className="sip-close" onClick={close} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
        <span className="sip-icon" aria-hidden="true">
          <Icon name="user" size={24} />
        </span>
        <h2>Sign in to continue</h2>
        <p>{reason}</p>
        <div className="sip-actions">
          <Link to="/login" className="sip-btn primary" onClick={close}>
            Sign in
          </Link>
          <Link to="/register" className="sip-btn" onClick={close}>
            Create account
          </Link>
        </div>
        <button type="button" className="sip-later" onClick={close}>
          Not now
        </button>
      </div>
    </>
  );
}
