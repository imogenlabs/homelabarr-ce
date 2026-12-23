import { describe, it, expect, beforeAll, vi } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs';
import yaml from 'yaml';
import { fileURLToPath } from 'url';

// HLCE-419: following the Traefik guide without Authelia, every app answered 404, because
// its template asks for a login that is not there.
vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn() }));

import { spawn } from 'child_process';
import { CLIBridge } from './cli-bridge.js';

const LOGIN = 'traefik.http.routers.app-rtr.middlewares=chain-authelia@file';
const RULE = 'traefik.http.routers.app-rtr.rule=Host(`app.${DOMAIN}`)';
let appPath;
let labelsSeen;

beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-that-is-definitely-32-plus-chars-long';
  process.env.CLI_BRIDGE_HOST_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-419-'));
  process.env.DATA_DIR = path.join(dir, 'data');
  appPath = path.join(dir, 'app.yml');
  fs.writeFileSync(appPath, yaml.stringify({ services: { app: { image: 'x', labels: ['traefik.enable=true', RULE, LOGIN] } } }));
  vi.mocked(spawn).mockImplementation((_cmd, args) => {
    labelsSeen = yaml.parse(fs.readFileSync(args[args.indexOf('-f') + 1], 'utf8')).services.app.labels;
    return { stdout: { on: vi.fn() }, stderr: { on: vi.fn() }, on: vi.fn((e, cb) => { if (e === 'close') setTimeout(() => cb(0), 0); }) };
  });
});

const deploy = async (method, listContainers) => {
  const docker = { listContainers: vi.fn(listContainers) };
  const bridge = new CLIBridge({ executeWithRetry: operation => operation(docker) });
  vi.spyOn(bridge, 'ensureTraefikRunning').mockResolvedValue();
  vi.spyOn(bridge, 'ensureAutheliaRunning').mockResolvedValue();
  await bridge[method](appPath, { domain: 'home.test' });
  return docker;
};

describe('the login in Traefik mode', () => {
  it('is left out when the server has no Authelia, running or stopped', async () => {
    const docker = await deploy('deployWithTraefik', async () => []);
    expect(docker.listContainers).toHaveBeenCalledWith({ all: true, filters: { name: ['authelia'] } });
    expect(labelsSeen).toEqual(['traefik.enable=true', RULE]);
  });

  it('stays when the server has Authelia', async () => {
    await deploy('deployWithTraefik', async () => [{ Id: 'a' }]);
    expect(labelsSeen).toContain(LOGIN);
  });

  it('stays when Docker cannot say', async () => {
    await deploy('deployWithTraefik', async () => { throw new Error('no answer'); });
    expect(labelsSeen).toContain(LOGIN);
  });

  it('always stays in Traefik + Authelia mode', async () => {
    await deploy('deployWithAuthelia', async () => []);
    expect(labelsSeen).toContain(LOGIN);
  });
});

describe('dropAutheliaLogin', () => {
  it('keeps the other middlewares of a router, in either label style', () => {
    const key = 'traefik.http.routers.a.middlewares';
    const doc = { services: {
      list: { labels: [`${key}=chain-authelia@file,gzip@docker`, 'note=chain-authelia@file'] },
      map: { labels: { [key]: 'gzip@docker, chain-authelia@docker', other: 1 } },
      only: { labels: { [key]: 'chain-authelia' } },
      none: {},
    } };
    CLIBridge.dropAutheliaLogin(doc);
    expect(doc.services.list.labels).toEqual([`${key}=gzip@docker`, 'note=chain-authelia@file']);
    expect(doc.services.map.labels).toEqual({ [key]: 'gzip@docker', other: 1 });
    expect(doc.services.only.labels).toEqual({});
  });
});

describe('the timezone apps get', () => {
  it('is the one HomelabARR runs with, or UTC', () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      expect(CLIBridge.trustedDefaults().TZ).toBe('America/New_York');
      delete process.env.TZ;
      expect(CLIBridge.trustedDefaults().TZ).toBe('UTC');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});
