// Creates (or resets) the test account that Google Play reviewers log in with.
//
//   node scripts/create-reviewer.js <email> <password> [name]
//
// Uses the database in backend/.env, so run it with the .env of the server the app talks to.
// The password is only taken from the command line - it is never stored in a file. Put the same
// email and password in Play Console -> App content -> App access.
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const User = require('../models/userModel');

(async () => {
  const [email, password, name = 'Play Review'] = process.argv.slice(2);
  if (!email || !password) {
    console.error('Usage: node scripts/create-reviewer.js <email> <password> [name]');
    process.exit(1);
  }
  if (password.length < 8) throw new Error('The password must be at least 8 characters.');
  const normalized = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, 12);
  const existing = await User.findByEmail(normalized);
  if (existing) {
    await User.update(existing.id, { passwordHash });
    console.log(`Reviewer account ${normalized} already existed - password reset.`);
  } else {
    await User.create({ name, email: normalized, passwordHash });
    console.log(`Reviewer account ${normalized} created.`);
  }
})()
  .catch((err) => {
    console.error('Failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
