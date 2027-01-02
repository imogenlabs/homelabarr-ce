import { describe, it, expect, beforeAll, vi } from 'vitest';
import path from 'path';
import { fileURLToPath } from 'url';

vi.mock('child_process', () => ({
  spawn: vi.fn(),
  execSync: vi.fn(),
}));

import { CLIBridge } from './cli-bridge.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE = 'https://wiki.homelabarr.com/guides/traefik-setup/';

// A bridge whose Docker answers with these containers, or fails with this error.
function bridgeSeeing(answer) {
  const listContainers = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const bridge = new CLIBridge({ executeWithRetry: vi.fn(async (operation) => operation({ listContainers })) });
  bridge.executeDockerCompose = vi.fn(async () => ({ success: true }));
  return { bridge, listContainers };
}

beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-that-is-definitely-32-plus-chars-long';
  process.env.CLI_BRIDGE_HOST_PATH = repoRoot;
});

describe('a Traefik deploy needs a running Traefik', () => {
  it('leaves a running Traefik alone', async () => {
    const { bridge, listContainers } = bridgeSeeing([{ Id: 'abc', Names: ['/traefik'] }]);
    await expect(bridge.ensureTraefikRunning()).resolves.toBeUndefined();
    expect(listContainers).toHaveBeenCalledWith({ filters: { status: ['running'], name: ['traefik'] } });
    expect(bridge.executeDockerCompose).not.toHaveBeenCalled();
  });

  it('accepts a Traefik that compose named itself', async () => {
    const { bridge } = bridgeSeeing([{ Id: 'abc', Names: ['/compose-traefik-1'] }]);
    await expect(bridge.ensureTraefikRunning()).resolves.toBeUndefined();
  });

  it('says it is not running and links the guide', async () => {
    const { bridge } = bridgeSeeing([]);
    await expect(bridge.ensureTraefikRunning()).rejects.toThrow(`Traefik is not running on this server, so nothing would open at the app's address. Set it up first: ${GUIDE}`);
  });

  it('says so when Docker cannot be asked, instead of "not running"', async () => {
    const { bridge } = bridgeSeeing(new Error('connect ECONNREFUSED'));
    await expect(bridge.ensureTraefikRunning()).rejects.toThrow(/could not ask Docker/);
    await expect(new CLIBridge().ensureTraefikRunning()).rejects.toThrow(/could not ask Docker/);
  });

  it.each(['traefik', 'authelia'])('stops a %s deploy before Compose runs', async (type) => {
    const { bridge } = bridgeSeeing([]);
    await expect(bridge.deployApplication('sonarr', {}, { type })).rejects.toThrow(/Traefik is not running/);
    expect(bridge.executeDockerCompose).not.toHaveBeenCalled();
  });
});

describe('a deploy with the Authelia login', () => {
  it('has nothing to say when Authelia runs here', async () => {
    const { bridge, listContainers } = bridgeSeeing([{ Id: 'abc', Names: ['/authelia'] }]);
    expect(await bridge.autheliaWarning()).toBeNull();
    expect(listContainers).toHaveBeenCalledWith({ filters: { status: ['running'], name: ['authelia'] } });
  });

  it('warns, and does not stop, when Authelia is not here', async () => {
    const { bridge } = bridgeSeeing([]);
    expect(await bridge.autheliaWarning()).toContain('Authelia is not running on this server. Unless it runs somewhere else');
  });

  it('warns when Docker cannot be asked', async () => {
    const { bridge } = bridgeSeeing(new Error('timeout'));
    expect(await bridge.autheliaWarning()).toMatch(/could not ask Docker/);
  });
});
