import api from './api';

export async function register({ name, email, password }) {
  const { data } = await api.post('/auth/register', { name, email, password });
  return data; // { token, user }
}

export async function login({ email, password }) {
  const { data } = await api.post('/auth/login', { email, password });
  return data; // { token, user }
}

/** "Continue with Google": the ID token from Google Identity Services -> { token, user, created } */
export async function googleSignIn(credential) {
  const { data } = await api.post('/auth/google', { credential });
  return data;
}

export async function fetchProfile() {
  const { data } = await api.get('/auth/profile');
  return data.user;
}

export async function updateProfile(fields) {
  const { data } = await api.put('/auth/profile', fields);
  return data.user;
}

/** "Forgot password": the server emails a reset link (same answer whether or not the email exists). */
export async function forgotPassword(email) {
  const { data } = await api.post('/auth/forgot-password', { email });
  return data; // { message }
}

/** Set a new password with the token from the reset link. */
export async function resetPassword({ token, password }) {
  const { data } = await api.post('/auth/reset-password', { token, password });
  return data; // { message, token, user }
}

/** Delete the signed-in account and all of its data on the server. */
export async function deleteAccount() {
  const { data } = await api.delete('/auth/account', { data: { confirm: 'DELETE' } });
  return data; // { message }
}
