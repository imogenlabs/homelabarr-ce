import { TOTP, Secret } from 'otpauth';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';

// Cost 12 in production; tests may lower it via BCRYPT_COST for speed.
const BCRYPT_COST = Number(process.env.BCRYPT_COST) || 12;

// Path seam: align with auth.js/stars.js (CONFIG_DIR) so tests redirect MFA
// storage to a tmp dir instead of clobbering real server/config.
const CONFIG_DIR = process.env.CONFIG_DIR || path.join(process.cwd(), 'server', 'config');
const MFA_FILE = path.join(CONFIG_DIR, 'mfa.json');
const PENDING_FILE = path.join(CONFIG_DIR, 'mfa-pending.json');

const recoveryNote = userId => path.join(CONFIG_DIR, `mfa-recovered-${encodeURIComponent(userId)}`);

function loadMfa() {
  try { return JSON.parse(fs.readFileSync(MFA_FILE, 'utf8')); } catch { return {}; }
}
function saveMfa(data) {
  fs.writeFileSync(MFA_FILE, JSON.stringify(data, null, 2));
}
function loadPending() {
  try { return JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8')); } catch { return {}; }
}
function savePending(data) {
  fs.writeFileSync(PENDING_FILE, JSON.stringify(data, null, 2));
}

export function newTotp(username) {
  return new TOTP({
    issuer: 'HomelabARR',
    label: username,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: new Secret({ size: 20 }),
  });
}

export function verifyTotp(secret, code) {
  const totp = new TOTP({
    issuer: 'HomelabARR',
    label: '',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  });
  return totp.validate({ token: code, window: 1 }) !== null;
}

export function makeBackupCodes(n = 10) {
  return Array.from({ length: n }, () => crypto.randomBytes(5).toString('hex'));
}

export async function hashBackupCodes(codes) {
  return Promise.all(codes.map(c => bcrypt.hash(c, BCRYPT_COST)));
}

export async function verifyBackupCode(code, hashes) {
  for (let i = 0; i < hashes.length; i++) {
    if (hashes[i] && await bcrypt.compare(code, hashes[i])) return i;
  }
  return -1;
}

export function getMfaForUser(userId) {
  const recovered = fs.statSync(recoveryNote(userId), { throwIfNoEntry: false });
  return recovered ? { recoveredAt: recovered.mtime.toISOString() } : loadMfa()[userId] || null;
}

export function saveMfaForUser(userId, data) {
  const all = loadMfa();
  all[userId] = data;
  saveMfa(all);
}

export function disableMfaForUser(userId) {
  const all = loadMfa();
  delete all[userId];
  saveMfa(all);
  clearRecovery(userId);
}

// Turned off from the server's own terminal (disable-mfa.js), which is another process. It only
// leaves a note: two processes writing mfa.json could lose a change, or have the server read half
// a file and let someone in without a code. While the note is there it wins over mfa.json. The
// server removes it once the recovery is in the audit log, or when two-factor is turned on again.
export function recoverMfaForUser(userId) {
  fs.writeFileSync(recoveryNote(userId), '');
}

export function clearRecovery(userId) {
  fs.rmSync(recoveryNote(userId), { force: true });
}

export function setPendingMfa(userId, data) {
  const all = loadPending();
  all[userId] = data;
  savePending(all);
}

export function getPendingMfa(userId) {
  const all = loadPending();
  const entry = all[userId];
  if (!entry || entry.exp < Date.now()) return null;
  return entry;
}

export function clearPendingMfa(userId) {
  const all = loadPending();
  delete all[userId];
  savePending(all);
}
