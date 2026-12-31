import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// HLCE-335: the CLI bridge reads the public app catalogue beside the user's own
// templates in apps/myapps. CE's older bundled categories under apps/ are not listed.

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-that-is-definitely-32-plus-chars-long';
const { CLIBridge, appFileStem } = await import('./cli-bridge.js');

let root;
let bridge;
const saved = {};

function write(rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-bridge-catalog-'));
  // The catalogue: two groups.
  write('catalog/media-video/mv-pvr/sonarr/docker-compose.yml', [
    'services:',
    '  sonarr:',
    '    image: lscr.io/linuxserver/sonarr:latest',
    '    container_name: sonarr',
    '    environment:',
    '      - TZ=${TZ}',
    '    ports:',
    '      - "8989:8989"',
    '    labels:',
    '      - "traefik.enable=true"',
    '      - "traefik.http.routers.sonarr-rtr.tls.certresolver=cloudflare"',
    '',
  ].join('\n'));
  write('catalog/media-video/mv-pvr/sonarr/metadata.json', JSON.stringify({
    name: 'sonarr', displayName: 'Sonarr', description: 'Smart PVR for TV shows.', projectUrl: 'https://sonarr.tv',
  }));
  write('catalog/media-video/mv-pvr/sonarr/icon.webp', 'icon');
  // Compose allows environment as a map.
  write('catalog/home-automation/ha-mqtt/mosquitto/docker-compose.yml', [
    'services:',
    '  mosquitto:',
    '    image: eclipse-mosquitto:2',
    '    environment:',
    '      TZ: ${TZ}',
    '      RETRIES: 3',
    '',
  ].join('\n'));
  // Retired by the catalogue: one beside Sonarr, and one alone in its group.
  write('catalog/media-video/mv-pvr/readarr/docker-compose.yml', 'services:\n  readarr:\n    image: readarr:1\n');
  write('catalog/media-video/mv-pvr/readarr/metadata.json', JSON.stringify({ name: 'readarr', deprecated: true }));
  write('catalog/crypto/cr-wallets/oldwallet/docker-compose.yml', 'services:\n  oldwallet:\n    image: oldwallet:1\n');
  write('catalog/crypto/cr-wallets/oldwallet/metadata.json', JSON.stringify({ name: 'oldwallet', deprecated: true }));
  write('catalog/.catalog-lock.json', JSON.stringify({ release: 'catalog-test', commit: 'c'.repeat(40) }));
  // The user's own template, and one of CE's older bundled categories.
  write('apps/myapps/mine.yml', 'services:\n  mine:\n    image: nginx:1\n');
  write('apps/media-servers/plex.yml', 'services:\n  plex:\n    image: plex:1\n');

  for (const key of ['CLI_BRIDGE_HOST_PATH', 'CATALOG_PATH']) saved[key] = process.env[key];
  process.env.CLI_BRIDGE_HOST_PATH = root;
  delete process.env.CATALOG_PATH;
  bridge = new CLIBridge();
});

afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

describe('CLIBridge with the app catalogue', () => {
  it('loads the catalogue from <root>/catalog by default', () => {
    expect(bridge.catalogPath).toBe(path.join(root, 'catalog'));
    expect(bridge.catalog.apps.size).toBe(4);
    expect(bridge.catalog.release).toBe('catalog-test');
  });

  it('honours CATALOG_PATH', () => {
    process.env.CATALOG_PATH = path.join(root, 'elsewhere');
    try {
      const other = new CLIBridge();
      expect(other.catalogPath).toBe(path.join(root, 'elsewhere'));
      expect(other.catalog.apps.size).toBe(0);
    } finally {
      delete process.env.CATALOG_PATH;
    }
  });

  it('lists catalogue apps by group, plus the user\'s own templates, and not the old bundled categories', async () => {
    const apps = await bridge.getAvailableApplications();
    expect(Object.keys(apps).sort()).toEqual(['home-automation', 'media-video', 'myapps']);
    expect(apps.myapps.map(a => a.id)).toEqual(['myapps-mine']);
    expect(Object.values(apps).flat().map(a => a.id)).not.toContain('media-servers-plex');
  });

  it('does not offer an app the catalogue has retired, nor a tab holding only retired apps', async () => {
    const apps = await bridge.getAvailableApplications();
    expect(Object.values(apps).flat().map(a => a.id).sort()).toEqual(['mosquitto', 'myapps-mine', 'sonarr']);
    expect(bridge.getCatalogGroups(apps).map(g => g.id)).not.toContain('crypto');
  });

  it('leads an id from the older bundled templates to the catalogue app of the same name', () => {
    expect(bridge.resolveAppPath('media-management-sonarr')).toBe(bridge.resolveAppPath('sonarr'));
    expect(bridge.resolveAppPath('media-management-readarr')).toBe(bridge.resolveAppPath('readarr'));
    // A file that is there still wins, a name nobody has stays missing, and the user's own
    // folder never falls through to the catalogue.
    expect(bridge.resolveAppPath('media-servers-plex')).toBe(path.join(root, 'apps/media-servers/plex.yml'));
    expect(bridge.resolveAppPath('ai-nope')).toBe(path.join(root, 'apps/ai/nope.yml'));
    expect(bridge.resolveAppPath('myapps-sonarr')).toBe(path.join(root, 'apps/myapps/sonarr.yml'));
  });

  it('still finds a retired app someone already runs, so it can be stopped, removed and read', () => {
    expect(bridge.resolveAppPath('readarr')).toBe(path.join(root, 'catalog/media-video/mv-pvr/readarr/docker-compose.yml'));
  });

  it('describes a catalogue app from its metadata, with icon, project and source links', async () => {
    const apps = await bridge.getAvailableApplications();
    const sonarr = apps['media-video'].find(a => a.id === 'sonarr');
    expect(sonarr).toMatchObject({
      id: 'sonarr',
      name: 'sonarr',
      category: 'media-video',
      subcategory: 'mv-pvr',
      displayName: 'Sonarr',
      description: 'Smart PVR for TV shows.',
      image: 'lscr.io/linuxserver/sonarr:latest',
      ports: { 8989: 8989 },
      iconUrl: '/applications/sonarr/icon',
      projectUrl: 'https://sonarr.tv',
      sourceUrl: 'https://github.com/imogenlabs/eightly-templates/tree/main/media-video/mv-pvr/sonarr',
      filePath: 'media-video/mv-pvr/sonarr',
      requiresTraefik: true,
    });
  });

  it('reads an environment written as a map', async () => {
    const apps = await bridge.getAvailableApplications();
    const mosquitto = apps['home-automation'].find(a => a.id === 'mosquitto');
    expect(mosquitto.environment).toEqual({ TZ: '${TZ}', RETRIES: '3' });
    expect(mosquitto.iconUrl).toBeNull();
    expect(mosquitto.displayName).toBe('Mosquitto');
  });

  it('parses the catalogue once and reuses it', async () => {
    const first = await bridge.getCatalogApplications();
    const second = await bridge.getCatalogApplications();
    expect(second).toBe(first);
  });

  it('builds the tabs from the catalogue groups, then the user\'s own templates', async () => {
    const apps = await bridge.getAvailableApplications();
    expect(bridge.getCatalogGroups(apps)).toEqual([
      { id: 'home-automation', label: 'Home Automation', subcategories: [{ id: 'ha-mqtt', label: 'MQTT' }] },
      { id: 'media-video', label: 'Movies & TV', subcategories: [{ id: 'mv-pvr', label: 'DVR & Recording' }] },
      { id: 'myapps', label: 'My Apps', subcategories: [] },
    ]);
  });

  it('leaves out an empty My Apps tab', () => {
    expect(bridge.getCatalogGroups({ myapps: [] }).map(g => g.id)).toEqual(['home-automation', 'media-video']);
  });
});

describe('resolveAppPath', () => {
  it('finds a catalogue app by its folder name', () => {
    expect(bridge.resolveAppPath('sonarr')).toBe(path.join(root, 'catalog/media-video/mv-pvr/sonarr/docker-compose.yml'));
  });

  it('finds the user\'s own template under apps/', () => {
    expect(bridge.resolveAppPath('myapps-mine')).toBe(path.join(root, 'apps/myapps/mine.yml'));
  });

  it('rejects an id that would leave the apps folder', () => {
    expect(() => bridge.resolveAppPath('myapps-../../etc/passwd')).toThrow(/Invalid path component|Path traversal/);
    expect(() => bridge.resolveAppPath('__proto__')).toThrow();
    expect(() => bridge.resolveAppPath(undefined)).toThrow();
  });

  it('gives a catalogue app\'s icon, and nothing for others', () => {
    expect(bridge.getAppIcon('sonarr')).toBe(path.join(root, 'catalog/media-video/mv-pvr/sonarr/icon.webp'));
    expect(bridge.getAppIcon('mosquitto')).toBeNull();
    expect(bridge.getAppIcon('myapps-mine')).toBeNull();
    expect(bridge.getAppIcon('constructor')).toBeNull();
    expect(bridge.getAppIcon(42)).toBeNull();
  });

  it('feeds the deploy checks for catalogue apps', () => {
    expect(bridge.findInvalidPorts('sonarr', { port_8989: 'abc' })).toEqual(expect.any(Array));
    expect(bridge.findUnresolvedVariables('sonarr', {}, { type: 'standard' })).toEqual(expect.any(Array));
  });
});

describe('appFileStem', () => {
  it('names a catalogue app after its folder and a flat template after its file', () => {
    expect(appFileStem('/c/media-video/mv-pvr/sonarr/docker-compose.yml')).toBe('sonarr');
    expect(appFileStem('/apps/myapps/mine.yml')).toBe('mine');
  });
});

describe('catalogue defaults', () => {
  it('provides a default for POOL_ROOT and respects POOL_ROOT in the environment', () => {
    const prev = process.env.POOL_ROOT;
    delete process.env.POOL_ROOT;
    try {
      expect(CLIBridge.trustedDefaults().POOL_ROOT).toBe('/mnt');
      expect(CLIBridge.ENV_DEFAULTS.POOL_ROOT).toBe('/mnt');
      process.env.POOL_ROOT = '/tank';
      expect(CLIBridge.trustedDefaults().POOL_ROOT).toBe('/tank');
    } finally {
      if (prev === undefined) delete process.env.POOL_ROOT; else process.env.POOL_ROOT = prev;
    }
  });
});
