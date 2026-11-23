// "Continue with Google": checks the ID token Google gives the website (Google Identity Services)
// and returns the Google account's verified email and name.
// The token is verified by Google itself (its tokeninfo endpoint checks the signature and expiry);
// we then check it was issued for OUR app (GOOGLE_CLIENT_ID) by Google, and that the email is verified.
// GOOGLE_CLIENT_ID: the OAuth "Web application" client ID from Google Cloud Console - several can be
// given, comma-separated (e.g. a web and an Android client).
const { HttpError } = require('../middleware/errorHandler');

const clientIds = () =>
  String(process.env.GOOGLE_CLIENT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function isConfigured() {
  return clientIds().length > 0;
}

/** -> { sub, email, name, picture } of a valid Google ID token, or throws a 401/503 HttpError. */
async function verifyIdToken(idToken) {
  if (!isConfigured()) throw new HttpError(503, 'Google sign-in is not set up on this server.');
  if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 5000) throw new HttpError(400, 'Missing Google credential.');
  let info;
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new HttpError(401, 'Google sign-in failed. Please try again.');
    info = await res.json();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, 'Could not reach Google to check the sign-in. Please try again.');
  }
  const issuerOk = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  const audienceOk = clientIds().includes(info.aud);
  const notExpired = Number(info.exp) * 1000 > Date.now();
  const emailOk = info.email && (info.email_verified === true || info.email_verified === 'true');
  if (!issuerOk || !audienceOk || !notExpired) throw new HttpError(401, 'Google sign-in failed. Please try again.');
  if (!emailOk) throw new HttpError(401, 'Your Google account email is not verified.');
  return { sub: info.sub, email: String(info.email).toLowerCase(), name: info.name || info.given_name || '', picture: info.picture || null };
}

module.exports = { isConfigured, verifyIdToken, clientIds };
