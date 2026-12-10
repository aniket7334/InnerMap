const bcrypt = require('bcryptjs');
const User = require('../models/userModel');
const { signToken } = require('../services/tokenService');
const crypto = require('crypto');
const { HttpError } = require('../middleware/errorHandler');
const google = require('../services/googleAuthService');
const mail = require('../services/mailService');
const jwt = require('jsonwebtoken');
const { jwt: jwtConfig, appUrl, nodeEnv } = require('../config/env');

const SALT_ROUNDS = 12;

async function register(req, res) {
  const name = req.body.name.trim();
  const email = req.body.email.trim().toLowerCase();

  if (await User.findByEmail(email)) throw new HttpError(409, 'An account with this email already exists');

  const passwordHash = await bcrypt.hash(req.body.password, SALT_ROUNDS);
  const user = await User.create({ name, email, passwordHash });
  res.status(201).json({ token: signToken(user), user });
}

async function login(req, res) {
  const email = req.body.email.trim().toLowerCase();
  const row = await User.findByEmail(email);
  // Same message for unknown email and wrong password, so accounts cannot be enumerated.
  const ok = row && (await bcrypt.compare(req.body.password, row.password));
  if (!ok) throw new HttpError(401, 'Invalid email or password');

  const user = await User.findById(row.id);
  res.json({ token: signToken(user), user });
}

/**
 * "Continue with Google": signs in the account with the Google email, or creates it on first use.
 * A new account gets a random password nobody knows (Google is how it signs in).
 */
async function googleSignIn(req, res) {
  const g = await google.verifyIdToken(req.body?.credential);
  let row = await User.findByEmail(g.email);
  let created = false;
  if (!row) {
    const name = (g.name || g.email.split('@')[0]).trim().slice(0, 100) || 'Inner Map user';
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), SALT_ROUNDS);
    await User.create({ name, email: g.email, passwordHash });
    row = await User.findByEmail(g.email);
    created = true;
  }
  const user = await User.findById(row.id);
  res.status(created ? 201 : 200).json({ token: signToken(user), user, created });
}

/** Whether "Continue with Google" is available (the app shows the button only then). */
function googleConfig(_req, res) {
  res.json({ enabled: google.isConfigured() });
}

async function getProfile(req, res) {
  const user = await User.findById(req.user.id);
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ user });
}

async function updateProfile(req, res) {
  const { name, email, currentPassword, newPassword, locationHistoryEnabled } = req.body;
  const fields = {};

  if (name !== undefined) fields.name = name.trim();

  if (email !== undefined) {
    const normalized = email.trim().toLowerCase();
    const existing = await User.findByEmail(normalized);
    if (existing && existing.id !== req.user.id) throw new HttpError(409, 'That email is already in use');
    fields.email = normalized;
  }

  if (newPassword !== undefined) {
    const row = await User.findByIdWithPassword(req.user.id);
    if (!currentPassword || !(await bcrypt.compare(currentPassword, row.password))) {
      throw new HttpError(400, 'Current password is incorrect', { currentPassword: 'Current password is incorrect' });
    }
    fields.passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  }

  if (locationHistoryEnabled !== undefined) fields.locationHistoryEnabled = locationHistoryEnabled;

  const user = await User.update(req.user.id, fields);
  res.json({ user });
}

// ---- Forgot / reset password -------------------------------------------------------------
// The reset link carries a short-lived token signed with JWT_SECRET plus the account's current
// password hash: once the password changes (the link was used, or the user changed it), every
// older link stops working. No extra table is needed.
const RESET_TTL = '1h';
const resetSecret = (row) => `${jwtConfig.secret}:reset:${row.password}`;

async function forgotPassword(req, res) {
  const email = req.body.email.trim().toLowerCase();
  if (!mail.isConfigured() && nodeEnv === 'production') {
    throw new HttpError(503, 'Password reset by email is not available yet. Please try again later.');
  }
  const row = await User.findByEmail(email);
  if (row) {
    const token = jwt.sign({ sub: String(row.id), purpose: 'password-reset' }, resetSecret(row), { expiresIn: RESET_TTL });
    const link = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    if (mail.isConfigured()) {
      await mail.sendMail({
        to: row.email,
        subject: 'Reset your InnerMap password',
        text: `Hi ${row.name},\n\nOpen this link to choose a new InnerMap password (it works for 1 hour):\n${link}\n\nIf you did not ask for this, ignore this email - your password stays the same.`,
        html: `<p>Hi ${escapeHtml(row.name)},</p><p>Open this link to choose a new InnerMap password (it works for 1 hour):</p><p><a href="${link}">Reset my password</a></p><p>If you did not ask for this, ignore this email - your password stays the same.</p>`,
      });
    } else {
      // development without SMTP: the link is in the server log
      console.log(`[auth] Password reset link for ${row.email}: ${link}`);
    }
  }
  // Same answer whether or not the email has an account, so accounts cannot be discovered.
  res.json({ message: 'If an account exists for this email, we sent a link to reset the password.' });
}

async function resetPassword(req, res) {
  const invalid = () => new HttpError(400, 'This reset link is invalid or has expired. Ask for a new one.');
  const decoded = jwt.decode(req.body.token);
  if (!decoded?.sub || decoded.purpose !== 'password-reset') throw invalid();
  const row = await User.findByIdWithPassword(Number(decoded.sub));
  if (!row) throw invalid();
  try {
    jwt.verify(req.body.token, resetSecret(row));
  } catch {
    throw invalid();
  }
  const passwordHash = await bcrypt.hash(req.body.password, SALT_ROUNDS);
  const user = await User.update(row.id, { passwordHash });
  res.json({ message: 'Your password was changed. You can log in now.', token: signToken(user), user });
}

// ---- Delete account (Google Play: in-app and web deletion) -----------------------------------
async function deleteAccount(req, res) {
  if (req.body?.confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.', { confirm: 'Type DELETE to confirm' });
  const removed = await User.remove(req.user.id);
  if (!removed) throw new HttpError(404, 'User not found');
  res.json({ message: 'Your account and its data were deleted.' });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

module.exports = { register, login, googleSignIn, googleConfig, getProfile, updateProfile, forgotPassword, resetPassword, deleteAccount };
