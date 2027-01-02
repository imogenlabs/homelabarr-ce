import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLock, archiveUrl, countApps, installArchive, isInstalled, LOCK_COPY } from '../scripts/fetch-catalog.mjs';

// HLCE-335: the build step that installs the catalogue release pinned in catalog.lock.

const COMMIT = 'a'.repeat(40);
let work;

// Builds a catalogue archive shaped like GitHub's: one top folder holding the repo.
function makeArchive({ apps = ['ai/ai-llm/ollama', 'tools/dashboards/homepage'], stats = apps.length, extra = [], licenses = ['LICENSE', 'NOTICE'] } = {}) {
  const top = path.join(work, 'src', `eightly-templates-${COMMIT}`);
  for (const rel of apps) {
    fs.mkdirSync(path.join(top, rel), { recursive: true });
    fs.writeFileSync(path.join(top, rel, 'docker-compose.yml'), 'services: {}\n');
  }
  for (const rel of [...extra, ...licenses]) {
    fs.mkdirSync(path.dirname(path.join(top, rel)), { recursive: true });
    fs.writeFileSync(path.join(top, rel), 'x');
  }
  if (stats !== null) fs.writeFileSync(path.join(top, 'catalog-stats.json'), JSON.stringify({ apps: stats }));
  const file = path.join(work, 'catalog.tgz');
  execFileSync('tar', ['-czf', file, '-C', path.join(work, 'src'), path.basename(top)]);
  const archive = fs.readFileSync(file);
  return { archive, sha256: createHash('sha256').update(archive).digest('hex') };
}

function lockFor(sha256) {
  return { repository: 'imogenlabs/eightly-templates', release: 'catalog-test', commit: COMMIT, sha256 };
}

beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-catalog-test-'));
});

afterEach(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

describe('readLock', () => {
  function write(lock) {
    const file = path.join(work, 'catalog.lock');
    fs.writeFileSync(file, JSON.stringify(lock));
    return file;
  }

  it('reads a complete lock', () => {
    const lock = lockFor('b'.repeat(64));
    expect(readLock(write(lock))).toEqual(lock);
  });

  it.each([
    [{ release: undefined }, /no release/],
    [{ commit: 'main' }, /full commit SHA/],
    [{ sha256: 'abc' }, /64 hex/],
    [{ repository: 'not a repo' }, /imogenlabs\/eightly-templates/],
  ])('refuses a lock with %o', (change, message) => {
    expect(() => readLock(write({ ...lockFor('b'.repeat(64)), ...change }))).toThrow(message);
  });

  it('builds the archive address from the pinned commit', () => {
    expect(archiveUrl(lockFor('b'.repeat(64)))).toBe(`https://codeload.github.com/imogenlabs/eightly-templates/tar.gz/${COMMIT}`);
  });
});

describe('installArchive', () => {
  it('installs the app groups, the stats file, the licenses and a copy of the lock', () => {
    const { archive, sha256 } = makeArchive({ extra: ['schema/template.schema.json', 'README.md', '.github/workflows/x.yml'] });
    const dest = path.join(work, 'catalog');

    expect(installArchive(archive, lockFor(sha256), dest)).toBe(2);
    expect(fs.readdirSync(dest).sort()).toEqual([LOCK_COPY, 'LICENSE', 'NOTICE', 'ai', 'catalog-stats.json', 'tools']);
    expect(countApps(dest)).toBe(2);
    expect(isInstalled(lockFor(sha256), dest)).toBe(true);
    // Nothing staged is left behind.
    expect(fs.readdirSync(work).filter(f => f.startsWith('.catalog-staging-'))).toEqual([]);
  });

  it.each(['LICENSE', 'NOTICE'])('refuses a catalogue without its %s', (missing) => {
    const { archive, sha256 } = makeArchive({ licenses: ['LICENSE', 'NOTICE'].filter(name => name !== missing) });
    const dest = path.join(work, 'catalog');
    expect(() => installArchive(archive, lockFor(sha256), dest)).toThrow(`catalogue archive has no ${missing}`);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('installs again over a copy that has no licenses', () => {
    const { archive, sha256 } = makeArchive();
    const dest = path.join(work, 'catalog');
    installArchive(archive, lockFor(sha256), dest);
    fs.rmSync(path.join(dest, 'NOTICE'));
    expect(isInstalled(lockFor(sha256), dest)).toBe(false);
  });

  it('replaces an older catalogue in dest', () => {
    const dest = path.join(work, 'catalog');
    fs.mkdirSync(path.join(dest, 'old-group'), { recursive: true });
    const { archive, sha256 } = makeArchive();
    installArchive(archive, lockFor(sha256), dest);
    expect(fs.existsSync(path.join(dest, 'old-group'))).toBe(false);
  });

  it('refuses an archive that does not match the lock, before unpacking', () => {
    const { archive } = makeArchive();
    const dest = path.join(work, 'catalog');
    expect(() => installArchive(archive, lockFor('0'.repeat(64)), dest)).toThrow(/does not match catalog.lock/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('refuses a catalogue whose app count disagrees with its stats file', () => {
    const { archive, sha256 } = makeArchive({ stats: 3 });
    const dest = path.join(work, 'catalog');
    expect(() => installArchive(archive, lockFor(sha256), dest)).toThrow(/holds 2 app folders but its catalog-stats.json says 3/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('refuses a catalogue without a stats file', () => {
    const { archive, sha256 } = makeArchive({ stats: null });
    expect(() => installArchive(archive, lockFor(sha256), path.join(work, 'catalog'))).toThrow(/no catalog-stats.json/);
  });
});

describe('isInstalled', () => {
  it('is false when nothing or another release is installed', () => {
    const dest = path.join(work, 'catalog');
    expect(isInstalled(lockFor('b'.repeat(64)), dest)).toBe(false);
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, LOCK_COPY), JSON.stringify(lockFor('c'.repeat(64))));
    expect(isInstalled(lockFor('b'.repeat(64)), dest)).toBe(false);
  });
});

describe('countApps', () => {
  it('counts only folders three levels down that hold a compose file', () => {
    fs.mkdirSync(path.join(work, 'c/g/s/app'), { recursive: true });
    fs.writeFileSync(path.join(work, 'c/g/s/app/docker-compose.yml'), '');
    fs.mkdirSync(path.join(work, 'c/g/s/nocompose'), { recursive: true });
    fs.mkdirSync(path.join(work, 'c/.hidden/s/app'), { recursive: true });
    fs.writeFileSync(path.join(work, 'c/.hidden/s/app/docker-compose.yml'), '');
    fs.writeFileSync(path.join(work, 'c/g/file.txt'), '');
    expect(countApps(path.join(work, 'c'))).toBe(1);
  });
});
