import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { CHANNELS, notesFor, problemsIn, compose, buildMessage, receiptIn, announce } from '../scripts/announce-release.mjs';

// HLCE-425: each release is announced in Discord with what changed.

const REPO = 'imogenlabs/homelabarr-ce';
const CHANGELOG = `# Changelog

## [Unreleased]

## [v9.9.9] - January 1, 2027

### Fixes
- **Backups restore again**: they stopped halfway.
- Faster start.

## [v9.9.8] - December 1, 2026
- Older note.
`;
const [CE, IL] = CHANNELS;
const HOOKS = { [CE.secret]: 'https://discord.test/ce/token-ce', [IL.secret]: 'https://discord.test/il/token-il' };
const env = { GH_TOKEN: 't', ...HOOKS };

// A fake Discord and GitHub. `over` replaces the answer for one "METHOD url" key.
function world({ body = 'Notes', over = {}, release = {} } = {}) {
  const calls = [];
  const state = { body };
  const fetchFn = async (url, { method = 'GET', body: sent } = {}) => {
    calls.push({ method, url, sent: sent && JSON.parse(sent) });
    const key = Object.keys(over).find(k => `${method} ${url}`.startsWith(k));
    if (key) { const a = over[key]; if (a instanceof Error) throw a; return { status: a.status, json: async () => a.json || {} }; }
    if (url.includes('/releases/tags/')) return { status: 200, json: async () => ({ id: 7, body: state.body, ...release }) };
    if (method === 'PATCH') { state.body = JSON.parse(sent).body; return { status: 200, json: async () => ({}) }; }
    const channel = url.startsWith(HOOKS[CE.secret]) ? CE : IL;
    if (method === 'POST') return { status: 200, json: async () => ({ id: channel === CE ? '111' : '222' }) };
    return { status: 200, json: async () => ({ guild_id: channel.guild, channel_id: '5', name: 'hook' }) };
  };
  const logs = [];
  const run = (more = {}) => announce({ tag: 'v9.9.9', message: 'hello', repo: REPO, env, fetchFn, log: l => logs.push(l), ...more });
  return { run, state, logs, posts: () => calls.filter(c => c.method === 'POST') };
}

describe('the message', () => {
  it('carries the version and only that release\'s notes', () => {
    const text = buildMessage('v9.9.9', CHANGELOG, REPO);
    expect(text).toContain('**HomelabARR v9.9.9 is out.**');
    expect(text).toContain('- **Backups restore again**: they stopped halfway.\n- Faster start.');
    expect(text).not.toContain('Older note');
    expect(text).toContain(`https://github.com/${REPO}/releases/tag/v9.9.9`);
    expect(notesFor('v9.9.8', CHANGELOG)).toEqual(['Older note.']);
  });

  it('refuses a tag that is not a release, a release with no notes, and words customers should not read', () => {
    expect(() => buildMessage('v9.9.9-rc1', CHANGELOG, REPO)).toThrow(/not a release tag/);
    expect(() => buildMessage('v9.9.7', CHANGELOG, REPO)).toThrow(/no notes/);
    expect(() => buildMessage('v9.9.9', CHANGELOG.replace('Faster start', 'Faster start (HLCE-425)'), REPO)).toThrow(/HLCE-425/);
    expect(problemsIn('built from 5c1d7e2f9a, see #803')).toEqual(['5c1d7e2f9a', '#803']);
    expect(problemsIn('port 8080, 1234567 apps, feedback, v2.8.1')).toEqual([]);
  });

  it('leaves out whole notes when they do not fit, and says how many', () => {
    const text = compose('v9.9.9', Array.from({ length: 12 }, () => 'x'.repeat(300)), REPO);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).toMatch(/- And \d+ more in the full notes\./);
    expect(() => compose('v9.9.9', ['a'], 'x'.repeat(2000))).toThrow(/cannot fit/);
  });

  it('can be built for the newest release in the real changelog', () => {
    const changelog = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
    const newest = /^## \[(v[\d.]+)\]/m.exec(changelog)[1];
    expect(buildMessage(newest, changelog, REPO)).toContain(newest);
  });
});

describe('announcing', () => {
  it('posts once in each channel, pings nobody, and does not post again on a second run', async () => {
    const w = world();
    expect(await w.run()).toEqual([]);
    expect(w.posts().map(p => p.url)).toEqual([`${HOOKS[CE.secret]}?wait=true`, `${HOOKS[IL.secret]}?wait=true`]);
    expect(w.posts()[0].sent).toEqual({ content: 'hello', flags: 4, allowed_mentions: { parse: [] } });
    expect(w.state.body.startsWith('Notes')).toBe(true);
    expect([receiptIn(w.state.body, CE), receiptIn(w.state.body, IL)]).toEqual(['111', '222']);
    expect(await w.run()).toEqual([]);
    expect(w.posts()).toHaveLength(2);
  });

  it('checks both webhooks without posting', async () => {
    const w = world();
    expect(await w.run({ check: true })).toEqual([]);
    expect(w.posts()).toEqual([]);
    expect(w.logs).toHaveLength(2);
    expect(w.logs.join()).not.toContain('token-');
  });

  it('checks the webhooks before the release is published', async () => {
    const w = world({ over: { 'GET https://api.github.com': { status: 404 } } });
    expect(await w.run({ check: true })).toEqual([]);
    expect(w.logs).toHaveLength(2);
    expect(w.posts()).toEqual([]);
  });

  it('keeps what a webhook address already asks for, and refuses one that is not an address', async () => {
    const w = world();
    const problems = await w.run({ env: { ...env, [CE.secret]: `${HOOKS[CE.secret]}?thread_id=123`, [IL.secret]: 'oops' } });
    expect(w.posts().map(p => p.url)).toEqual([`${HOOKS[CE.secret]}?thread_id=123&wait=true`]);
    expect(problems).toEqual([expect.stringMatching(/NOT announced in Imogen Labs announcements.*not a web address/)]);
  });

  it('reports a missing secret and still posts in the other channel', async () => {
    const w = world();
    const problems = await w.run({ env: { ...env, [CE.secret]: ' ' } });
    expect(problems).toEqual([expect.stringMatching(/NOT announced in HomelabARR releases: the DISCORD_RLS secret is not set/)]);
    expect(w.posts()).toHaveLength(1);
  });

  it.each([
    ['a deleted webhook', { [`GET ${HOOKS[CE.secret]}`]: { status: 404 } }, /does not answer \(404\)/, 1],
    ['a webhook of another server', { [`GET ${HOOKS[CE.secret]}`]: { status: 200, json: { guild_id: '1' } } }, /another server \(1\)/, 1],
    ['a refused post', { [`POST ${HOOKS[CE.secret]}`]: { status: 400 } }, /Discord answered 400/, 2],
    ['no answer to the post', { [`POST ${HOOKS[CE.secret]}`]: new TypeError(`failed ${HOOKS[CE.secret]}`) }, /may or may not have been announced/, 2],
  ])('reports %s without showing the address', async (_, over, expected, posts) => {
    const w = world({ over });
    const problems = await w.run();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(expected);
    expect(problems[0]).not.toContain('token-');
    expect(w.posts()).toHaveLength(posts);
  });

  it('says not to run again when a receipt could not be saved', async () => {
    const problems = await world({ over: { PATCH: { status: 403 } } }).run();
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/WAS announced.*Do not run this again/);
  });

  it('posts nothing without a published release', async () => {
    for (const w of [world({ over: { 'GET https://api.github.com': { status: 404 } } }), world({ release: { prerelease: true } }), world({ release: { draft: true } })]) {
      expect(await w.run()).toHaveLength(1);
      expect(w.posts()).toEqual([]);
    }
  });
});
