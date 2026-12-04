import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs';
import { fileURLToPath } from 'url';

vi.mock('child_process', () => ({
  spawn: vi.fn(),
  execSync: vi.fn(),
}));

import { CLIBridge } from './cli-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

let traefikDir;

function managerReturning(result) {
  const docker = { listContainers: vi.fn(async () => result) };
  return {
    docker,
    executeWithRetry: vi.fn(async (operation) => operation(docker)),
  };
}

function bridgeWith(dockerManager) {
  const bridge = new CLIBridge(dockerManager);
  bridge.traefik = traefikDir;
  bridge.executeDockerCompose = vi.fn(async () => ({ success: true }));
  return bridge;
}

beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-that-is-definitely-32-plus-chars-long';
  process.env.CLI_BRIDGE_HOST_PATH = repoRoot;
  traefikDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-399-'));
  fs.writeFileSync(path.join(traefikDir, 'docker-compose.yml'), 'services: {}\n');
  fs.mkdirSync(path.join(traefikDir, 'authelia'));
  fs.writeFileSync(path.join(traefikDir, 'authelia', 'docker-compose.yml'), 'services: {}\n');
});

afterAll(() => {
  fs.rmSync(traefikDir, { recursive: true, force: true });
});

describe.each([
  ['traefik', 'ensureTraefikRunning', () => path.join(traefikDir, 'docker-compose.yml')],
  ['authelia', 'ensureAutheliaRunning', () => path.join(traefikDir, 'authelia', 'docker-compose.yml')],
])('%s running check', (name, method, composeFile) => {
  it('leaves a running container alone', async () => {
    const manager = managerReturning([{ Id: 'abc', Names: [`/${name}`] }]);
    const bridge = bridgeWith(manager);

    await bridge[method]();

    expect(manager.docker.listContainers).toHaveBeenCalledWith({
      filters: { status: ['running'], name: [name] },
    });
    expect(bridge.executeDockerCompose).not.toHaveBeenCalled();
  });

  it('brings the service up when no container is running', async () => {
    const manager = managerReturning([]);
    const bridge = bridgeWith(manager);

    await bridge[method]();

    expect(manager.docker.listContainers).toHaveBeenCalledWith({
      filters: { status: ['running'], name: [name] },
    });
    expect(bridge.executeDockerCompose).toHaveBeenCalledWith(composeFile(), 'up -d');
  });

  it('treats a Docker API error as not running', async () => {
    const manager = managerReturning([]);
    manager.docker.listContainers.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const bridge = bridgeWith(manager);

    await bridge[method]();

    expect(bridge.executeDockerCompose).toHaveBeenCalledWith(composeFile(), 'up -d');
  });

  it('treats a missing docker manager as not running', async () => {
    const bridge = bridgeWith(undefined);

    await bridge[method]();

    expect(bridge.executeDockerCompose).toHaveBeenCalledWith(composeFile(), 'up -d');
  });
});
