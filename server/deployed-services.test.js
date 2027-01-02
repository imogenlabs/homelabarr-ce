import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

let CLIBridge;
beforeAll(async () => {
  process.env.JWT_SECRET ||= 'test-secret-key-that-is-definitely-32-plus-chars-long';
  ({ CLIBridge } = await import('./cli-bridge.js'));
});

// HLCE-432: which containers the deploy check watches.
describe('deployedServices', () => {
  const of = (yml) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'services-')), 'wiki.yml');
    fs.writeFileSync(file, yml);
    return CLIBridge.prototype.deployedServices.call({}, file);
  };

  it('names the app itself, also when its database comes first', () => {
    expect(of('services:\n  db: {image: postgres}\n  wiki: {image: wiki}\n')).toMatchObject({ services: ['db', 'wiki'], main: 'wiki' });
  });

  it('leaves out services that Compose does not start', () => {
    expect(of('services:\n  wiki: {image: wiki, ports: ["1:1"]}\n  tools: {image: t, profiles: [debug]}\n  off: {image: o, scale: 0}\n  none: {image: n, deploy: {replicas: 0}}\n'))
      .toMatchObject({ services: ['wiki'], main: 'wiki' });
  });
});
