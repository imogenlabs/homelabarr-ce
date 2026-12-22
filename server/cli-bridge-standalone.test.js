import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs';
import yaml from 'yaml';
import { fileURLToPath } from 'url';

// HLCE-414: an app written for Traefik still opens in Standard mode, and one
// that saves to a host folder starts when that folder does not exist yet.
// child_process is mocked; each test reads the compose file the deploy wrote.

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn() }));

import { spawn } from 'child_process';
import { CLIBridge } from './cli-bridge.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const label = (name, port) => `traefik.http.services.${name}-svc.loadbalancer.server.port=${port}`;

// The shape of the catalogue's sonarr template.
const sonarr = () => ({
  services: {
    sonarr: {
      image: 'lscr.io/linuxserver/sonarr:latest',
      networks: ['${DOCKERNETWORK}'],
      volumes: ['${APPFOLDER}/sonarr:/config:rw', 'unionfs_data:/data'],
      labels: ['traefik.enable=true', label('sonarr', 8989)],
    },
  },
  networks: { proxy: { external: true } },
  volumes: {
    unionfs_data: { driver: 'local', driver_opts: { type: 'none', o: 'bind', device: '${POOL_ROOT:-/mnt}/data' } },
  },
});

let bridge;
let dir;
let composeSeen;
beforeAll(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-that-is-definitely-32-plus-chars-long';
  process.env.CLI_BRIDGE_HOST_PATH = repoRoot;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-414-'));
  process.env.DATA_DIR = path.join(dir, 'data');
  bridge = new CLIBridge();
  vi.spyOn(bridge, 'ensureTraefikRunning').mockResolvedValue();
  vi.spyOn(bridge, 'ensureAutheliaRunning').mockResolvedValue();
});

beforeEach(() => {
  composeSeen = undefined;
  vi.mocked(spawn).mockReset();
  vi.mocked(spawn).mockImplementation((_cmd, args) => {
    composeSeen = yaml.parse(fs.readFileSync(args[args.indexOf('-f') + 1], 'utf8'));
    return {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn((event, cb) => { if (event === 'close') setTimeout(() => cb(0), 0); }),
    };
  });
});

function template(name, doc) {
  const folder = path.join(dir, name);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'docker-compose.yml');
  fs.writeFileSync(file, yaml.stringify(doc));
  return file;
}

describe('the port of an app written for Traefik', () => {
  it('is published in Standard mode, and the Traefik labels still go', async () => {
    await bridge.deployStandard(template('sonarr', sonarr()), {});
    expect(composeSeen.services.sonarr.ports).toEqual(['8989:8989']);
    expect(composeSeen.services.sonarr.labels).toBeUndefined();
  });

  it('can be moved in the dialog', async () => {
    await bridge.deployStandard(template('sonarr', sonarr()), { port_8989: '9000' });
    expect(composeSeen.services.sonarr.ports).toEqual(['9000:8989']);
  });

  it.each(['deployWithTraefik', 'deployWithAuthelia'])('is not published by %s', async (deploy) => {
    await bridge[deploy](template('sonarr', sonarr()), { port_8989: '9000' });
    expect(composeSeen.services.sonarr.ports).toBeUndefined();
    expect(composeSeen.services.sonarr.labels).toContain(label('sonarr', 8989));
  });

  it('is offered to the dialog without changing the template', () => {
    const doc = sonarr();
    expect(CLIBridge.offeredPorts(doc, 'sonarr')).toEqual({ ports: { 8989: 8989 }, proxyPortOnly: true, usesDnsPort: false });
    expect(doc).toEqual(sonarr());
  });

  it('is checked when it is not a port number', () => {
    const file = template('sonarr', sonarr());
    vi.spyOn(bridge, 'resolveAppPath').mockReturnValueOnce(file);
    expect(bridge.findInvalidPorts('sonarr', { port_8989: 'abc' })).toEqual(['port_8989']);
  });

  it('is not checked behind Traefik, which does not open it', () => {
    const file = template('sonarr', sonarr());
    vi.spyOn(bridge, 'resolveAppPath').mockReturnValueOnce(file);
    expect(bridge.findInvalidPorts('sonarr', { port_8989: 'abc' }, { type: 'traefik' })).toEqual([]);
  });

  it('goes to the service named after the app, never to its database', () => {
    const doc = { services: { db_filerun: { image: 'mariadb' }, filerun: { labels: [label('filerun', 80)] } } };
    CLIBridge.rewriteForStandard(doc, 'filerun');
    expect(doc.services.filerun.ports).toEqual(['80:80']);
    expect(doc.services.db_filerun.ports).toBeUndefined();
  });

  it('is left alone when no service is named after the app', () => {
    const doc = { services: { prometheus: { labels: [label('prometheus', 9090)] }, cadvisor: { labels: [label('cadvisor', 8080)] } } };
    CLIBridge.rewriteForStandard(doc, 'monitoring');
    expect(doc.services.prometheus.ports).toBeUndefined();
    expect(doc.services.cadvisor.ports).toBeUndefined();
  });

  it('reads labels written as a map', () => {
    const doc = { services: { app: { labels: { 'traefik.http.services.app.loadbalancer.server.port': 3000 } } } };
    expect(CLIBridge.publishProxyPort(doc, 'app')).toBe(true);
    expect(doc.services.app.ports).toEqual(['3000:3000']);
  });

  it.each([
    ['has its own ports', { ports: ['8080:80'], labels: [label('app', 80)] }],
    ['shares the host network', { network_mode: 'host', labels: [label('app', 80)] }],
    ['names no port', { labels: ['traefik.enable=true'] }],
  ])('is not added when the app %s', (_why, app) => {
    const doc = { services: { app } };
    const before = structuredClone(app.ports);
    expect(CLIBridge.publishProxyPort(doc, 'app')).toBe(false);
    expect(doc.services.app.ports).toEqual(before);
  });
});

describe('a volume that points at a host folder', () => {
  it.each(['deployStandard', 'deployWithTraefik', 'deployWithAuthelia'])('becomes a bind mount in %s', async (deploy) => {
    await bridge[deploy](template('sonarr', sonarr()), {});
    expect(composeSeen.services.sonarr.volumes).toEqual(['${APPFOLDER}/sonarr:/config:rw', '${POOL_ROOT:-/mnt}/data:/data']);
    expect(composeSeen.volumes).toBeUndefined();
  });

  it('keeps mount options, handles the long form and leaves other volumes alone', () => {
    const doc = {
      services: {
        app: { volumes: ['media:/media:ro', 'db:/db', { type: 'volume', source: 'media', target: '/m', volume: { nocopy: true } }] },
        side: {},
      },
      volumes: {
        media: { driver_opts: { type: 'none', o: 'bind', device: '/mnt/data/media' } },
        db: null,
        nas: { driver: 'local', driver_opts: { type: 'nfs', o: 'addr=10.0.0.2', device: ':/x' } },
      },
    };
    CLIBridge.bindHostFolders(doc);
    expect(doc.services.app.volumes).toEqual([
      '/mnt/data/media:/media:ro',
      'db:/db',
      { type: 'bind', source: '/mnt/data/media', target: '/m', bind: { create_host_path: true } },
    ]);
    expect(Object.keys(doc.volumes)).toEqual(['db', 'nas']);
  });
});

describe('an app that answers DNS on port 53', () => {
  const dns = () => ({
    services: {
      pihole: {
        ports: ['${PORTBLOCK}:8008:80', '${PORTBLOCK}:53:53', '${PORTBLOCK}:53:53/udp', { target: 53, published: 53, protocol: 'udp' }],
      },
    },
  });

  it('takes port 53 only on the address given, and its other ports everywhere', async () => {
    await bridge.deployStandard(template('pihole', dns()), { dnsAddress: '192.168.1.10' });
    expect(composeSeen.services.pihole.ports).toEqual([
      '${PORTBLOCK}:8008:80',
      '192.168.1.10:53:53',
      '192.168.1.10:53:53/udp',
      { target: 53, published: 53, protocol: 'udp', host_ip: '192.168.1.10' },
    ]);
  });

  it('is left as written without an address, or when DNS was moved to another port', async () => {
    await bridge.deployStandard(template('pihole', dns()), {});
    expect(composeSeen.services.pihole.ports).toEqual(dns().services.pihole.ports);
    await bridge.deployStandard(template('pihole', { services: { pihole: { ports: ['53:53'] } } }), { port_53: '5353', dnsAddress: '192.168.1.10' });
    expect(composeSeen.services.pihole.ports).toEqual(['5353:53']);
  });

  it('is told apart in the catalog', () => {
    expect(CLIBridge.offeredPorts(dns(), 'pihole').usesDnsPort).toBe(true);
  });

  it.each(['server', '1.2.3.4:80', '${HOME}'])('refuses %j as an address', async (dnsAddress) => {
    await expect(bridge.deployStandard(template('pihole', dns()), { dnsAddress })).rejects.toThrow(/IP address/);
    expect(spawn).not.toHaveBeenCalled();
  });
});
