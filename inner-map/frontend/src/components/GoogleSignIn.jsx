// "Continue with Google" with Google's official button (Google Identity Services).
// Live when the app has a Google OAuth client ID (VITE_GOOGLE_CLIENT_ID) and the server has Google
// sign-in set up (GET /api/auth/google/config). Until then (and inside the Android app, where Google
// blocks web sign-in) the same-looking button explains that Google sign-in is coming soon.
import { useEffect, useRef, useState } from 'react';
import api from '../services/api';

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
let scriptPromise = null;

function loadGis() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GIS_SRC;
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error('Google sign-in could not load (no connection?).'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

/** Google's multi-colour "G" (as Google's sign-in branding asks). */
function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}

/**
 * @param mode       'signin' | 'signup' (button text)
 * @param onCredential  async (idToken) => void
 * @param onError    (message) => void
 */
export default function GoogleSignIn({ mode = 'signin', onCredential, onError, disabled = false, dividerText = 'or' }) {
  const holder = useRef(null);
  const [state, setState] = useState(CLIENT_ID && !window.Capacitor?.isNativePlatform?.() && !window.__INNERMAP_EXPO__ ? 'checking' : 'off');
  const [soon, setSoon] = useState(false);
  const handler = useRef(onCredential);
  handler.current = onCredential;

  // the server must be able to check Google sign-ins too
  useEffect(() => {
    if (state !== 'checking') return undefined;
    let live = true;
    api
      .get('/auth/google/config', { timeout: 15000 })
      .then(({ data }) => live && setState(data?.enabled ? 'loading' : 'off'))
      .catch(() => live && setState('off'));
    return () => {
      live = false;
    };
  }, [state]);

  useEffect(() => {
    if (state !== 'loading') return undefined;
    let live = true;
    loadGis()
      .then(() => {
        if (!live || !holder.current) return;
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: (resp) => {
            if (resp?.credential) Promise.resolve(handler.current?.(resp.credential)).catch(() => {});
            else onError?.('Google sign-in was cancelled.');
          },
          ux_mode: 'popup',
          itp_support: true,
        });
        const width = Math.min(400, Math.max(240, Math.round(holder.current.getBoundingClientRect().width)));
        window.google.accounts.id.renderButton(holder.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: mode === 'signup' ? 'signup_with' : 'continue_with',
          logo_alignment: 'center',
          width,
        });
        setState('ready');
      })
      .catch((err) => {
        if (live) {
          setState('off');
          onError?.(err.message);
        }
      });
    return () => {
      live = false;
    };
  }, [state, mode, onError]);

  // Not set up yet (no Google client ID, or inside the Android app): the same button, which says
  // so when tapped instead of doing nothing. Becomes the live Google button once configured.
  if (state === 'off') {
    return (
      <div className="google-signin static">
        <button type="button" className="google-static-btn" onClick={() => setSoon(true)} disabled={disabled} aria-describedby={soon ? 'google-soon' : undefined}>
          <GoogleLogo />
          <span>{mode === 'signup' ? 'Sign up with Google' : 'Continue with Google'}</span>
        </button>
        {soon && (
          <p className="google-soon" id="google-soon" role="status">
            Google sign-in is coming soon. For now, please {mode === 'signup' ? 'sign up' : 'log in'} with your email below.
          </p>
        )}
        {dividerText && (
          <div className="auth-or" role="separator">
            <span>{dividerText}</span>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className={`google-signin ${state} ${disabled ? 'is-disabled' : ''}`} aria-busy={state !== 'ready'}>
      <div ref={holder} className="google-signin-btn" />
      {state !== 'ready' && <div className="google-signin-skeleton" aria-hidden="true" />}
      {dividerText && (
        <div className="auth-or" role="separator">
          <span>{dividerText}</span>
        </div>
      )}
    </div>
  );
}

export const googleSignInConfigured = Boolean(CLIENT_ID);
