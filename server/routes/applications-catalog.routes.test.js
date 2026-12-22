import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import applicationRoutes from './applications.js';

// HLCE-335: the catalogue list carries its tabs, and catalogue icons are served by id.

let dir;
let iconFile;
let svgFile;

function buildApp(cliBridge) {
  const app = express();
  app.use(applicationRoutes({
    cliBridge,
    authEnabled: false,
    requireAuth: (req, res, next) => next(),
    optionalAuth: (req, res, next) => next(),
    sendError: (res, status, message) => res.status(status).json({ error: message }),
  }));
  return app;
}

function fakeBridge() {
  const icons = { sonarr: iconFile, plexlike: svgFile };
  return {
    catalog: { release: 'catalog-test', commit: 'c'.repeat(40) },
    getAvailableApplications: async () => ({
      'media-video': [{ id: 'sonarr', subcategory: 'mv-pvr' }],
      myapps: [{ id: 'myapps-mine' }],
    }),
    getCatalogGroups: (apps) => [
      { id: 'media-video', label: 'Video', subcategories: [{ id: 'mv-pvr', label: 'PVR' }] },
      ...(apps.myapps.length ? [{ id: 'myapps', label: 'My Apps', subcategories: [] }] : []),
    ],
    getAppIcon: (id) => icons[id] || null,
  };
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-routes-'));
  iconFile = path.join(dir, 'icon.webp');
  fs.writeFileSync(iconFile, Buffer.from('RIFF0000WEBP'));
  svgFile = path.join(dir, 'icon.svg');
  fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('GET /applications', () => {
  it('returns the apps with the category tabs and the pinned catalogue release', async () => {
    const res = await request(buildApp(fakeBridge())).get('/applications');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      source: 'cli',
      totalApps: 2,
      categories: ['media-video', 'myapps'],
      groups: [
        { id: 'media-video', label: 'Video', subcategories: [{ id: 'mv-pvr', label: 'PVR' }] },
        { id: 'myapps', label: 'My Apps', subcategories: [] },
      ],
      catalog: { release: 'catalog-test', commit: 'c'.repeat(40) },
    });
  });
});

describe('GET /applications/:appId/icon', () => {
  it('serves a catalogue icon with a cache header and an inert content policy', async () => {
    const res = await request(buildApp(fakeBridge())).get('/applications/sonarr/icon');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/webp/);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('keeps an SVG icon sandboxed when opened on its own', async () => {
    const res = await request(buildApp(fakeBridge())).get('/applications/plexlike/icon');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(res.headers['content-security-policy']).toContain('sandbox');
  });

  it('returns 404 for an app without an icon or an unknown id', async () => {
    const app = buildApp(fakeBridge());
    expect((await request(app).get('/applications/myapps-mine/icon')).status).toBe(404);
    expect((await request(app).get('/applications/..%2F..%2Fetc%2Fpasswd/icon')).status).toBe(404);
  });

  it('returns 404 when the icon file has gone', async () => {
    const bridge = { ...fakeBridge(), getAppIcon: () => path.join(dir, 'missing.webp') };
    expect((await request(buildApp(bridge)).get('/applications/sonarr/icon')).status).toBe(404);
  });

  it('returns 404 without a CLI bridge', async () => {
    expect((await request(buildApp(null)).get('/applications/sonarr/icon')).status).toBe(404);
  });
});
