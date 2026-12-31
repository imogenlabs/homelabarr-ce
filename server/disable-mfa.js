// Turns two-factor sign-in off for one user, for an owner whose phone and backup codes are
// gone. Run on the server, by someone who already controls Docker there:
//
//   sudo docker exec homelabarr-backend node server/disable-mfa.js USERNAME
//
// The password still applies, and the user's next sign-in puts it in the audit log. There is no
// web route for this on purpose.
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { getMfaForUser, recoverMfaForUser } from './mfa.js';

const CONFIG_DIR = process.env.CONFIG_DIR || path.join(process.cwd(), 'server', 'config');

/** Returns { ok, message } for the person at the terminal. */
export function disableMfaFor(username) {
  if (!username) return { ok: false, message: 'Say which user: node server/disable-mfa.js USERNAME' };
  let users;
  try {
    users = JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'users.json'), 'utf8'));
  } catch (error) {
    return { ok: false, message: `Could not read the users: ${error.message}` };
  }
  const user = users.find(u => u.username === username);
  if (!user) return { ok: false, message: `There is no user called "${username}".` };
  if (!getMfaForUser(user.id)?.secret) return { ok: true, message: `Two-factor sign-in is already off for ${username}.` };
  recoverMfaForUser(user.id);
  return { ok: true, message: `Two-factor sign-in is off for ${username}. They can sign in with their password.` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const { ok, message } = disableMfaFor(process.argv[2]);
  console[ok ? 'log' : 'error'](message);
  if (!ok) process.exitCode = 1;
}
