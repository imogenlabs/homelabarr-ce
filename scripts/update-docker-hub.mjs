// Publishes docs/docker-hub/<image>.md as that image's Docker Hub page, then reads it back.
// Needs DOCKERHUB_USERNAME and DOCKERHUB_TOKEN. Pass --check to validate the files only.
import { readFileSync } from 'node:fs';

const API = 'https://hub.docker.com/v2';
const NAMESPACE = 'smashingtags';
const PAGES = {
  'homelabarr-frontend': 'Your homelab, one App Store. The HomelabARR dashboard. Free and open source.',
  'homelabarr-backend': 'Your homelab, one App Store. The server behind HomelabARR. Free and open source.',
};

const pages = Object.entries(PAGES).map(([name, description]) => {
  const full = readFileSync(new URL(`../docs/docker-hub/${name}.md`, import.meta.url), 'utf8');
  if (description.length > 100) throw new Error(`${name}: the short description is over Docker Hub's 100 characters`);
  if (Buffer.byteLength(full) > 25_000) throw new Error(`${name}: the page is over Docker Hub's 25,000 bytes`);
  // The catalog changes daily, and new installs make their own first password.
  if (/\b\d[\d,]*\+?\s+(?:[\w-]+\s+){0,4}(apps|templates)\b/i.test(full)) throw new Error(`${name}: write "thousands of apps", not a count`);
  if (/admin\s*\/\s*admin/i.test(full)) throw new Error(`${name}: do not give a default password`);
  return { name, description, full };
});
console.log(`Checked ${pages.length} pages.`);
if (process.argv.includes('--check')) process.exit(0);

async function call(path, options) {
  const res = await fetch(API + path, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } });
  // Name the step and status only: a sign-in reply can hold a token.
  if (!res.ok) throw new Error(`${options?.method ?? 'GET'} ${path} answered ${res.status}`);
  return res.json();
}

const { DOCKERHUB_USERNAME: identifier, DOCKERHUB_TOKEN: secret } = process.env;
if (!identifier || !secret) throw new Error('DOCKERHUB_USERNAME and DOCKERHUB_TOKEN are required');
const { access_token: token } = await call('/auth/token', { method: 'POST', body: JSON.stringify({ identifier, secret }) });

for (const { name, description, full } of pages) {
  const path = `/repositories/${NAMESPACE}/${name}/`;
  await call(path, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ description, full_description: full }),
  });
  const live = await call(path);
  if (live.full_description?.trim() !== full.trim()) throw new Error(`${name}: Docker Hub did not keep the new page`);
  console.log(`Updated https://hub.docker.com/r/${NAMESPACE}/${name}`);
}
