#!/usr/bin/env node
// Announce a HomelabARR release in Discord: the version and that release's notes from
// CHANGELOG.md, once in each channel. Modelled on Eight.ly OS's announcer.
//
//   node scripts/announce-release.mjs --tag v2.8.1 --print   print the message, touch nothing
//   node scripts/announce-release.mjs --tag v2.8.1 --check   also test both webhooks, post nothing
//   node scripts/announce-release.mjs --tag v2.8.1           post it
//
// A missing or dead webhook is a failure, never a skip. After each post, the release body on
// GitHub gets a hidden receipt, so a second run posts nothing twice. Webhook addresses are
// never printed.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CHANNELS = [
  { id: 'homelabarr', name: 'HomelabARR releases', secret: 'DISCORD_RLS', guild: '1334411584927301682' },
  { id: 'imogenlabs', name: 'Imogen Labs announcements', secret: 'DISCORD_IMOGENLABS_WEBHOOK', guild: '1483988753512136946' },
];
const DISCORD_LIMIT = 2000;
const NO_EMBEDS = 4; // links stay links, without a preview card under the message

/** The notes under "## [tag]" in the changelog, one per bullet. */
export function notesFor(tag, changelog) {
  const lines = changelog.split('\n');
  const start = lines.findIndex(l => l.startsWith(`## [${tag}]`));
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? undefined : end)
    .filter(l => l.startsWith('- ')).map(l => l.slice(2).trim());
}

/** Things a customer should not read: ticket keys, commit hashes, pull request numbers. */
export function problemsIn(text) {
  return text.match(/\b(?:HLCE|SITE|EOS|TMPL|INFRA|KEEN|EBS|AMEM)-\d+\b|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b|(?<!\w)#\d+\b/g) || [];
}

export function compose(tag, notes, repo) {
  const head = `**HomelabARR ${tag} is out.**\n\nWhat changed:\n`;
  const tail = `\n\nInstalled with the one-line command? Run it again to update. New here? <https://homelabarr.com>`
    + `\nFull notes: <https://github.com/${repo}/releases/tag/${tag}>`;
  // Leave whole notes out from the end rather than cut one in half.
  for (let keep = notes.length; keep >= 0; keep--) {
    const left = notes.length - keep;
    const body = notes.slice(0, keep).map(n => `- ${n}`);
    if (left) body.push(`- And ${left} more in the full notes.`);
    const text = head + body.join('\n') + tail;
    if (text.length <= DISCORD_LIMIT) return text;
  }
  throw new Error('the message cannot fit in one Discord post');
}

export function buildMessage(tag, changelog, repo) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`"${tag}" is not a release tag like v2.8.1`);
  const notes = notesFor(tag, changelog);
  if (!notes.length) throw new Error(`CHANGELOG.md has no notes for ${tag}`);
  const bad = problemsIn(notes.join('\n'));
  if (bad.length) throw new Error(`the notes carry words a customer should not read: ${bad.join(', ')}`);
  return compose(tag, notes, repo);
}

export function receiptIn(body, channel) {
  return new RegExp(`<!-- announced in Discord: ${channel.id} (\\d+) -->`).exec(body || '')?.[1] || null;
}

// A failed request is reported by its kind only: the error text can carry the address.
async function request(fetchFn, url, options) {
  try {
    const res = await fetchFn(url, { ...options, signal: AbortSignal.timeout(30_000) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch (error) {
    return { status: 0, body: {}, error: error.name };
  }
}

function ok(res) { return res.status >= 200 && res.status < 300; }

/** Announce in every channel. Returns the problems; an empty list means all is well. */
export async function announce({ tag, message, repo, env, check = false, channels = CHANNELS, fetchFn = fetch, api = 'https://api.github.com', log = console.log }) {
  const gh = { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
  const release = await request(fetchFn, `${api}/repos/${repo}/releases/tags/${tag}`, { headers: gh });
  // A check may run before the release is published; posting may not.
  if (!ok(release) && !check) return [`${tag} was NOT announced: GitHub has no published release for it (answer ${release.status}).`];
  if ((release.body.prerelease || release.body.draft) && !check) return [`${tag} was NOT announced: it is a draft or a prerelease.`];
  let body = release.body.body || '';
  const problems = [];

  for (const channel of channels) {
    const not = `${tag} was NOT announced in ${channel.name}:`;
    const url = (env[channel.secret] || '').trim();
    if (!url) { problems.push(`${not} the ${channel.secret} secret is not set.`); continue; }
    const done = receiptIn(body, channel);
    if (done && !check) { log(`${channel.name}: already announced (message ${done}).`); continue; }

    // Reading a webhook posts nothing, and says which server it belongs to.
    if (!URL.canParse(url)) { problems.push(`${not} the ${channel.secret} secret is not a web address.`); continue; }
    const hook = await request(fetchFn, url, {});
    if (!ok(hook)) { problems.push(`${not} the ${channel.secret} webhook does not answer (${hook.status || hook.error}). It may have been deleted.`); continue; }
    if (hook.body.guild_id !== channel.guild) { problems.push(`${not} the ${channel.secret} webhook belongs to another server (${hook.body.guild_id}).`); continue; }
    if (check) { log(`${channel.name}: webhook "${hook.body.name}" works, channel ${hook.body.channel_id}.${done ? ` Already announced (message ${done}).` : ''}`); continue; }

    const postUrl = new URL(url);
    postUrl.searchParams.set('wait', 'true');
    const post = await request(fetchFn, postUrl.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: message, flags: NO_EMBEDS, allowed_mentions: { parse: [] } }),
    });
    if (!post.status) { problems.push(`${tag} may or may not have been announced in ${channel.name}: Discord did not answer (${post.error}). Look in the channel before running this again.`); continue; }
    if (!ok(post)) { problems.push(`${not} Discord answered ${post.status}.`); continue; }
    log(`${channel.name}: announced (message ${post.body.id}).`);

    const withReceipt = `${body.trimEnd()}\n\n<!-- announced in Discord: ${channel.id} ${post.body.id} -->\n`;
    const saved = await request(fetchFn, `${api}/repos/${repo}/releases/${release.body.id}`, { method: 'PATCH', headers: gh, body: JSON.stringify({ body: withReceipt }) });
    if (ok(saved)) body = withReceipt;
    else problems.push(`${tag} WAS announced in ${channel.name}, but the receipt was not saved (GitHub answered ${saved.status}). Do not run this again: it would post twice.`);
  }
  return problems;
}

async function main(args) {
  const tag = args[args.indexOf('--tag') + 1];
  if (!args.includes('--tag') || !tag) throw new Error('--tag is required');
  const repo = process.env.GITHUB_REPOSITORY || 'imogenlabs/homelabarr-ce';
  const message = buildMessage(tag, readFileSync(process.env.CHANGELOG_FILE || 'CHANGELOG.md', 'utf8'), repo);
  console.log(message);
  if (args.includes('--print')) return;
  console.log('---');
  const problems = await announce({ tag, message, repo, env: process.env, check: args.includes('--check') });
  for (const p of problems) console.error(`::error::${p}`);
  if (problems.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::Not announced: ${error.message}`);
    process.exitCode = 1;
  });
}
