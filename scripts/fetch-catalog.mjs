#!/usr/bin/env node
// Downloads the app catalogue release pinned in catalog.lock and installs its app folders.
//
//   node scripts/fetch-catalog.mjs [dest] [lockfile]
//
// dest defaults to ./catalog, lockfile to ./catalog.lock. The archive is checked against the
// lock's sha256 before anything is unpacked, and the install fails if the number of app folders
// does not match the catalogue's own catalog-stats.json. Used by Dockerfile.backend at build time
// and by developers before `npm run dev`. Nothing here runs on a user's machine.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCK_COPY = '.catalog-lock.json';
const CATALOG_REPO = 'imogenlabs/eightly-templates';
const HEX = '0123456789abcdef';
const NOT_GROUPS = new Set(['schema']);
const LICENSE_FILES = ['LICENSE', 'NOTICE'];

function safeHex(value, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    const idx = HEX.indexOf(value[i]);
    if (idx === -1) throw new Error('invalid hex value in catalog.lock');
    out += HEX[idx];
  }
  return out;
}

export function readLock(lockPath) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  for (const key of ['repository', 'release', 'commit', 'sha256']) {
    if (typeof lock[key] !== 'string' || !lock[key]) throw new Error(`catalog.lock has no ${key}`);
  }
  if (!/^[0-9a-f]{40}$/.test(lock.commit)) throw new Error('catalog.lock commit must be a full commit SHA');
  if (!/^[0-9a-f]{64}$/.test(lock.sha256)) throw new Error('catalog.lock sha256 must be 64 hex characters');
  if (lock.repository !== CATALOG_REPO) throw new Error(`catalog.lock repository must be ${CATALOG_REPO}`);
  return {
    repository: CATALOG_REPO,
    release: lock.release,
    commit: safeHex(lock.commit, 40),
    sha256: safeHex(lock.sha256, 64),
  };
}

export function archiveUrl(lock) {
  const repo = lock.repository === CATALOG_REPO ? CATALOG_REPO : null;
  if (!repo) throw new Error(`catalog.lock repository must be ${CATALOG_REPO}`);
  return `https://codeload.github.com/${repo}/tar.gz/${safeHex(lock.commit, 40)}`;
}

// Counts app folders: group/subcategory/app/ holding a docker-compose.yml.
export function countApps(root) {
  let n = 0;
  for (const group of fs.readdirSync(root, { withFileTypes: true })) {
    if (!group.isDirectory() || group.name.startsWith('.')) continue;
    for (const sub of fs.readdirSync(path.join(root, group.name), { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      for (const app of fs.readdirSync(path.join(root, group.name, sub.name), { withFileTypes: true })) {
        if (app.isDirectory() && fs.existsSync(path.join(root, group.name, sub.name, app.name, 'docker-compose.yml'))) n++;
      }
    }
  }
  return n;
}

// Checks the archive against the lock, unpacks it and installs the app groups and
// catalog-stats.json into dest (replacing what was there), with the catalogue's LICENSE and
// NOTICE, which its license says must travel with every copy. Returns the number of apps.
export function installArchive(archive, lock, dest) {
  const digest = createHash('sha256').update(archive).digest('hex');
  if (digest !== lock.sha256) {
    throw new Error(`catalogue archive sha256 ${digest} does not match catalog.lock ${lock.sha256}`);
  }
  // Staged beside dest, so nothing lands on another disk and the final copy stays local.
  const parent = path.dirname(path.resolve(dest));
  fs.mkdirSync(parent, { recursive: true });
  const staging = fs.mkdtempSync(path.join(parent, '.catalog-staging-'));
  try {
    const unpacked = path.join(staging, 'x');
    fs.mkdirSync(unpacked);
    // Stream the already-verified archive straight into tar (nothing written to disk first).
    execFileSync('tar', ['-xzf', '-', '-C', unpacked], { input: archive });
    const tops = fs.readdirSync(unpacked);
    if (tops.length !== 1) throw new Error('catalogue archive should hold one top folder');
    const src = path.join(unpacked, tops[0]);

    const statsFile = path.join(src, 'catalog-stats.json');
    if (!fs.existsSync(statsFile)) throw new Error('catalogue archive has no catalog-stats.json');
    const expected = JSON.parse(fs.readFileSync(statsFile, 'utf8')).apps;

    const out = path.join(staging, 'out');
    fs.mkdirSync(out);
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !NOT_GROUPS.has(entry.name)) {
        fs.renameSync(path.join(src, entry.name), path.join(out, entry.name));
      }
    }
    fs.renameSync(statsFile, path.join(out, 'catalog-stats.json'));
    for (const name of LICENSE_FILES) {
      if (!fs.existsSync(path.join(src, name))) throw new Error(`catalogue archive has no ${name}`);
      fs.renameSync(path.join(src, name), path.join(out, name));
    }

    const found = countApps(out);
    if (found !== expected) {
      throw new Error(`catalogue holds ${found} app folders but its catalog-stats.json says ${expected}`);
    }
    fs.writeFileSync(path.join(out, LOCK_COPY), JSON.stringify(lock, null, 2) + '\n');

    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(out, dest);
    return found;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

export function isInstalled(lock, dest) {
  try {
    const have = JSON.parse(fs.readFileSync(path.join(dest, LOCK_COPY), 'utf8'));
    return have.commit === lock.commit && have.sha256 === lock.sha256 &&
      LICENSE_FILES.every(name => fs.existsSync(path.join(dest, name)));
  } catch {
    return false;
  }
}

async function main() {
  const dest = process.argv[2] || 'catalog';
  const lock = readLock(process.argv[3] || 'catalog.lock');
  if (isInstalled(lock, dest)) {
    console.log(`Catalogue ${lock.release} is already in ${dest}`);
    return;
  }
  const res = await fetch(archiveUrl(lock));
  if (!res.ok) throw new Error(`downloading the catalogue failed: HTTP ${res.status}`);
  const archive = Buffer.from(await res.arrayBuffer());
  const n = installArchive(archive, lock, dest);
  console.log(`Installed catalogue ${lock.release} (${n} apps) into ${dest}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
