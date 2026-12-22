import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs';
import yaml from 'yaml';
import express from 'express';
import request from 'supertest';
import { fileURLToPath } from 'url';

// HLCE-415: the dialog asks for every setting the server insists on, also the
// ones used in a start command, a DNS list or an inline config file, and still
// never for one that could change the image, a mount or a security option.

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn() }));

import { spawn } from 'child_process';
import { CLIBridge } from './cli-bridge.js';
import deployRoutes from './routes/deploy.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Shapes taken from the catalogue: outline (cache), pihole (dns), podsync (config).
const outline = () => ({
  services: {
    outline: {
      image: 'outline',
      environment: ['REDIS_URL=redis://:${OUTLINE_REDIS_PASSWORD}@outline-redis:6379', 'DB=${OUTLINE_DB_PASSWORD}'],
    },
    'outline-redis': { image: 'redis:7-alpine', command: ['redis-server', '--requirepass', '${OUTLINE_REDIS_PASSWORD}'] },
  },
});
const pihole = () => ({
  services: {
    pihole: {
      image: 'pihole/pihole:latest',
      dns: ['${PORTBLOCK}', '${NS1}', '${NS2}'],
      environment: ['FTLCONF_dns_upstreams=${NS1};${NS2}'],
    },
  },
});
const podsync = () => ({
  services: { podsync: { image: 'podsync', configs: [{ source: 'cfg', target: '/app/config.toml' }] } },
  configs: { cfg: { content: 'url = "${FEED_URL}"\nhost = "${FEED_HOST:-localhost}"\n' } },
});

let bridge;
let dir;
let seen;
beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-that-is-definitely-32-plus-chars-long';
  process.env.CLI_BRIDGE_HOST_PATH = repoRoot;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-415-'));
  process.env.DATA_DIR = path.join(dir, 'data');
  bridge = new CLIBridge();
});

beforeEach(() => {
  seen = undefined;
  vi.mocked(spawn).mockReset();
  vi.mocked(spawn).mockImplementation((_cmd, args, options) => {
    seen = { env: options.env, doc: yaml.parse(fs.readFileSync(args[args.indexOf('-f') + 1], 'utf8')) };
    return {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event, cb) => { if (event === 'close') setTimeout(() => cb(0), 0); }),
    };
  });
});

function template(doc) {
  const file = path.join(dir, 'app.yml');
  fs.writeFileSync(file, yaml.stringify(doc));
  vi.spyOn(bridge, 'resolveAppPath').mockReturnValue(file);
  return file;
}

describe('which settings the dialog offers', () => {
  it.each([
    ['a DNS list', pihole(), { NS1: true, NS2: true }],
    ['an inline config file', podsync(), { FEED_URL: true, FEED_HOST: false }],
    ['a start command', { services: { a: { command: 'run --user ${APP_USER}' } } }, { APP_USER: true }],
    ['a YAML anchor block', { 'x-env': { K: '${APP_KEY}' }, services: { a: { environment: { K: '${APP_KEY}' } } } }, { APP_KEY: true }],
  ])('includes one used in %s', (_where, doc, expected) => {
    expect(Object.fromEntries(CLIBridge.settableVariables(doc))).toEqual(expected);
  });

  it.each([
    ['image', { image: '${X_NAME}' }],
    ['volumes', { volumes: ['${X_NAME}:/data'] }],
    ['ports', { ports: ['${X_NAME}:80'] }],
    ['security_opt', { security_opt: ['${X_NAME}'] }],
    ['labels', { labels: ['a=${X_NAME}'] }],
    ['devices', { devices: ['${X_NAME}'] }],
    ['entrypoint', { entrypoint: ['${X_NAME}'] }],
  ])('never includes one also used in %s', (_key, extra) => {
    const doc = { services: { a: { command: 'run ${X_NAME}', environment: ['N=${X_NAME}'], ...extra } } };
    expect(CLIBridge.settableVariables(doc).has('X_NAME')).toBe(false);
  });

  it('never includes one that names a config file on the host', () => {
    const doc = { services: { a: { command: '${X_NAME}' } }, configs: { c: { file: '${X_NAME}' } } };
    expect(CLIBridge.settableVariables(doc).has('X_NAME')).toBe(false);
  });
});

describe('a cache password only the app itself uses', () => {
  it('is generated when left empty, and both containers get the same one', async () => {
    const file = template(outline());
    expect(bridge.findUnresolvedVariables('app', { OUTLINE_DB_PASSWORD: 'db' })).toEqual([]);
    await bridge.deployStandard(file, { OUTLINE_DB_PASSWORD: 'db', OUTLINE_REDIS_PASSWORD: '' });
    expect(seen.env.OUTLINE_REDIS_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.stringify(seen.doc).match(/\$\{OUTLINE_REDIS_PASSWORD\}/g)).toHaveLength(2);
  });

  it('is the user\'s own when filled in', async () => {
    await bridge.deployStandard(template(outline()), { OUTLINE_DB_PASSWORD: 'db', OUTLINE_REDIS_PASSWORD: 'mine' });
    expect(seen.env.OUTLINE_REDIS_PASSWORD).toBe('mine');
  });

  it('is never made up for a database, which keeps its first password', () => {
    template(outline());
    expect(CLIBridge.internalPasswords(outline())).toEqual(['OUTLINE_REDIS_PASSWORD']);
    expect(bridge.findUnresolvedVariables('app', {})).toEqual(['OUTLINE_DB_PASSWORD']);
  });

  it('is asked for when the cache is the app, or other machines can reach it', () => {
    const cache = { command: 'redis-server --requirepass ${REDIS_PASSWORD}' };
    expect(CLIBridge.internalPasswords({ services: { redis: cache } })).toEqual([]);
    expect(CLIBridge.internalPasswords({
      services: { redis: { ...cache, ports: ['6379:6379'] }, app: { environment: ['P=${REDIS_PASSWORD}'] } },
    })).toEqual([]);
  });

  it('is never made up for a cache the user runs elsewhere', () => {
    const doc = { services: { a: { command: 'app --redis-password ${MY_REDIS_PASSWORD}' } } };
    expect(CLIBridge.internalPasswords(doc)).toEqual([]);
    expect(CLIBridge.settableVariables(doc).get('MY_REDIS_PASSWORD')).toBe(true);
  });
});

describe('values that would change more than themselves', () => {
  it.each(['a b', 'a"b', "a'b", 'a\\b'])('refuses %j in a start command', async (value) => {
    const file = template({ services: { a: { command: 'run --user ${APP_USER}' } } });
    expect(bridge.findUnsafeSettings('app', { APP_USER: value })).toEqual(['APP_USER']);
    await expect(bridge.deployStandard(file, { APP_USER: value })).rejects.toThrow(/APP_USER/);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('refuses a quote in an inline config file but allows a space', () => {
    template(podsync());
    expect(bridge.findUnsafeSettings('app', { FEED_URL: 'x"\nadmin = true' })).toEqual(['FEED_URL']);
    expect(bridge.findUnsafeSettings('app', { FEED_URL: 'my feed' })).toEqual([]);
  });

  it('leaves ordinary environment values alone', () => {
    template({ services: { a: { environment: ['T=${APP_TITLE}'] } } });
    expect(bridge.findUnsafeSettings('app', { APP_TITLE: 'It\'s "my" app' })).toEqual([]);
  });

  it('is answered by the deploy route with the setting\'s name', async () => {
    template({ services: { a: { command: 'run --user ${APP_USER}' } } });
    const app = express().use(express.json()).use(deployRoutes({
      cliBridge: bridge,
      logger: { info() {}, warn() {}, error() {} },
      authEnabled: false,
      optionalAuth: (_req, _res, next) => next(),
      getRequestMeta: () => ({}),
      logActivity() {},
    }));
    const res = await request(app).post('/deploy').send({ appId: 'app', config: { APP_USER: 'a b' } });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'Invalid setting', invalid: ['APP_USER'] });
  });
});

it('refuses a server address that is not one, by name', async () => {
  template(pihole());
  const app = express().use(express.json()).use(deployRoutes({
    cliBridge: bridge, logger: { info() {}, warn() {}, error() {} }, authEnabled: false,
    optionalAuth: (_req, _res, next) => next(), getRequestMeta: () => ({}), logActivity() {},
  }));
  const res = await request(app).post('/deploy').send({ appId: 'app', config: { dnsAddress: 'my-server' } });
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('Invalid server address');
});

it('says why an app with an inline config file cannot be installed', async () => {
  vi.mocked(spawn).mockImplementation(() => ({
    stdout: { on: vi.fn() },
    stderr: { on: vi.fn((_event, cb) => cb('<h1>403 Forbidden</h1>\nRequest forbidden by administrative rules.')) },
    on: vi.fn((event, cb) => { if (event === 'close') setTimeout(() => cb(1), 0); }),
  }));
  await expect(bridge.deployStandard(template(podsync()), { FEED_URL: 'x' })).rejects.toThrow(/needs a config file written/);
});

it('gives Docker no empty DNS server', async () => {
  await bridge.deployStandard(template(pihole()), { NS1: '1.1.1.1', NS2: '1.0.0.1' });
  expect(seen.doc.services.pihole.dns).toEqual(['${NS1}', '${NS2}']);
  expect(seen.env).toMatchObject({ NS1: '1.1.1.1', NS2: '1.0.0.1' });
});
