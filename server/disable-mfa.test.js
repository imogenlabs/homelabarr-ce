import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// HLCE-428: an owner who lost the phone and the backup codes can get back in.

const script = fileURLToPath(new URL('./disable-mfa.js', import.meta.url));
let dir;
const file = name => path.join(dir, name);
const mfa = () => JSON.parse(fs.readFileSync(file('mfa.json'), 'utf8'));

async function load() {
  vi.resetModules();
  process.env.CONFIG_DIR = dir;
  return (await import('./disable-mfa.js')).disableMfaFor;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-428-'));
  fs.writeFileSync(file('users.json'), JSON.stringify([{ id: 'u1', username: 'admin' }, { id: 'u2', username: 'sam' }]));
  fs.writeFileSync(file('mfa.json'), JSON.stringify({ u1: { secret: 'A' }, u2: { secret: 'B' } }));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.CONFIG_DIR;
});

describe('disableMfaFor', () => {
  it('turns it off for that user only', async () => {
    const disableMfaFor = await load();
    expect(disableMfaFor('admin')).toMatchObject({ ok: true, message: expect.stringMatching(/is off for admin/) });
    const { getMfaForUser } = await import('./mfa.js');
    expect(getMfaForUser('u1')).toEqual({ recoveredAt: expect.any(String) });
    expect(getMfaForUser('u2')).toEqual({ secret: 'B' });
    expect(disableMfaFor('admin').message).toMatch(/already off/);
  });

  it('never writes the file the running server writes, and wins over a write already under way', async () => {
    const disableMfaFor = await load();
    const before = fs.statSync(file('mfa.json'), { bigint: true });
    disableMfaFor('admin');
    const after = fs.statSync(file('mfa.json'), { bigint: true });
    expect([after.mtimeNs, after.ino]).toEqual([before.mtimeNs, before.ino]);

    // The server saves the record it read a moment before the command ran.
    const { saveMfaForUser, getMfaForUser, disableMfaForUser } = await import('./mfa.js');
    saveMfaForUser('u1', { secret: 'A' });
    expect(getMfaForUser('u1').secret).toBeUndefined();
    disableMfaForUser('u1');
    expect(getMfaForUser('u1')).toBeNull();
    expect(fs.readdirSync(dir).sort()).toEqual(['mfa.json', 'users.json']);
  });

  it('changes nothing for a name nobody has, no name, or users it cannot read', async () => {
    const disableMfaFor = await load();
    expect(disableMfaFor('nobody')).toMatchObject({ ok: false, message: expect.stringMatching(/no user called "nobody"/) });
    expect(disableMfaFor(undefined).ok).toBe(false);
    fs.rmSync(file('users.json'));
    expect(disableMfaFor('admin')).toMatchObject({ ok: false, message: expect.stringMatching(/Could not read/) });
    expect(Object.keys(mfa())).toEqual(['u1', 'u2']);
  });

  it('works as a command, and fails loudly', () => {
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8' });
    const good = run('admin');
    expect([good.status, good.stdout]).toEqual([0, expect.stringMatching(/is off for admin/)]);
    const bad = run('nobody');
    expect([bad.status, bad.stderr]).toEqual([1, expect.stringMatching(/no user/)]);
  });
});
