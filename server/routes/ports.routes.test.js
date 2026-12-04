import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// HLCE-271 AC3: integration tests for the port-discovery routes (ports.js) —
// GET /ports/check (dockerManager listContainers, with a template-mode fallback
// when Docker is missing) and GET /ports/available (listContainers +
// first-free-port scan). Exercises the real route factory and the REAL
// requireAuth middleware, with dockerManager mocked per the ticket Test Plan.
//
// Env must be set before auth.js is imported (its key/DB init runs at import),
// so all imports are dynamic and live in beforeAll.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-ports-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'x'.repeat(40);
process.env.DB_PATH = ':memory:';
process.env.CONFIG_DIR = tmp;
process.env.DATA_DIR = tmp;
process.env.AUDIT_DIR = path.join(tmp, 'audit');
process.env.SECRET_ROOT = path.join(tmp, 'no-secrets');
process.env.BCRYPT_COST = '4';
process.env.RATE_LIMIT_DISABLED = 'true';
delete process.env.SMTP_HOST;

let request, express, cookieParser;
let requireAuth, generateToken;
let portRoutes;

beforeAll(async () => {
  request = (await import('supertest')).default;
  express = (await import('express')).default;
  cookieParser = (await import('cookie-parser')).default;
  const auth = await import('../auth.js');
  requireAuth = auth.requireAuth;
  generateToken = auth.generateToken;
  portRoutes = (await import('./ports.js')).default;
});

const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

// A logged-in admin cookie produced by the REAL token signer, so the REAL
// requireAuth middleware accepts the request end-to-end.
function adminCookie() {
  const token = generateToken({ id: 'u-admin', username: 'admin', role: 'admin' });
  return `hl_session=${token}`;
}

function buildApp(overrides = {}) {
  const deps = {
    sendError: (res, status, message) => res.status(status).json({ error: message }),
    requireAuth,
    dockerManager: overrides.dockerManager,
    logger: silentLogger,
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(portRoutes(deps));
  return { app, deps };
}

// A dockerManager double for the port routes. listContainers is
// injectable so a test can return its own container list. Mirrors the real
// executeWithRetry contract: degraded + allowDegraded returns the fallback.
function dockerManagerStub(status = 'available', listContainers = vi.fn().mockResolvedValue([])) {
  return {
    _listContainers: listContainers,
    getServiceStatus: vi.fn().mockReturnValue(
      status === 'unavailable'
        ? { status: 'unavailable', message: 'Docker socket not accessible' }
        : { status: 'available', message: 'ok' }
    ),
    executeWithRetry: vi.fn(async (op, _name, opts = {}) => {
      if (status === 'unavailable' && opts.allowDegraded) return opts.fallbackValue;
      return op({ listContainers });
    }),
    createErrorResponse: vi.fn((operation, error) => ({
      success: false,
      operation,
      error: error?.message || String(error),
    })),
  };
}

describe('AC3 — GET /ports/check', () => {
  it('rejects an unauthenticated request with 401', async () => {
    const { app } = buildApp({ dockerManager: dockerManagerStub() });
    const res = await request(app).get('/ports/check');
    expect(res.status).toBe(401);
  });

  it('returns the used ports from the Docker API', async () => {
    const listContainers = vi.fn().mockResolvedValue([
      { Names: ['/a'], Ports: [{ IP: '0.0.0.0', PrivatePort: 80, PublicPort: 8080, Type: 'tcp' }] },
      { Names: ['/b'], Ports: [{ IP: '0.0.0.0', PrivatePort: 3000, PublicPort: 3000, Type: 'tcp' }] },
    ]);
    const { app } = buildApp({ dockerManager: dockerManagerStub('available', listContainers) });

    const res = await request(app).get('/ports/check').set('Cookie', adminCookie());

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe('docker-api');
    expect(res.body.usedPorts).toEqual([8080, 3000]);
    expect(listContainers).toHaveBeenCalledWith({ all: true });
  });

  // HLCE-384: the dialog needs to know whose port it is, so a redeploy of a
  // running app does not count the app's own port as busy.
  it('reports which containers hold each port', async () => {
    const listContainers = vi.fn().mockResolvedValue([
      {
        Names: ['/it-tools'],
        Ports: [
          { IP: '0.0.0.0', PrivatePort: 80, PublicPort: 8089, Type: 'tcp' },
          { IP: '::', PrivatePort: 80, PublicPort: 8089, Type: 'tcp' },
        ],
      },
      { Names: ['/web', '/web-alias'], Ports: [{ IP: '0.0.0.0', PrivatePort: 3000, PublicPort: 3000, Type: 'tcp' }] },
      { Names: ['/idle'], Ports: [] },
    ]);
    const { app } = buildApp({ dockerManager: dockerManagerStub('available', listContainers) });

    const res = await request(app).get('/ports/check').set('Cookie', adminCookie());

    expect(res.status).toBe(200);
    expect(res.body.owners).toEqual({ 8089: ['it-tools'], 3000: ['web', 'web-alias'] });
  });

  it('counts a port once when the API lists it for both IPv4 and IPv6', async () => {
    const listContainers = vi.fn().mockResolvedValue([
      {
        Names: ['/web'],
        Ports: [
          { IP: '0.0.0.0', PrivatePort: 80, PublicPort: 8080, Type: 'tcp' },
          { IP: '::', PrivatePort: 80, PublicPort: 8080, Type: 'tcp' },
        ],
      },
    ]);
    const { app } = buildApp({ dockerManager: dockerManagerStub('available', listContainers) });

    const res = await request(app).get('/ports/check').set('Cookie', adminCookie());

    expect(res.body.usedPorts).toEqual([8080]);
  });

  it('ignores containers and ports that are not published to the host', async () => {
    const listContainers = vi.fn().mockResolvedValue([
      { Names: ['/internal'], Ports: [{ PrivatePort: 5432, Type: 'tcp' }] },
      { Names: ['/stopped'], Ports: [] },
      { Names: ['/bare'] },
    ]);
    const { app } = buildApp({ dockerManager: dockerManagerStub('available', listContainers) });

    const res = await request(app).get('/ports/check').set('Cookie', adminCookie());

    expect(res.status).toBe(200);
    expect(res.body.usedPorts).toEqual([]);
    expect(res.body.owners).toEqual({});
  });

  it('falls back to template mode (not an error) when Docker is unavailable', async () => {
    const listContainers = vi.fn().mockRejectedValue(new Error('connect ENOENT /var/run/docker.sock'));
    const { app } = buildApp({ dockerManager: dockerManagerStub('available', listContainers) });

    const res = await request(app).get('/ports/check').set('Cookie', adminCookie());

    expect(res.status).toBe(200);
    expect(res.body.source).toBe('template-fallback');
    expect(res.body.docker.status).toBe('template-mode');
    expect(res.body.usedPorts).toEqual([30002, 8083]);
    expect(silentLogger.warn).toHaveBeenCalled();
  });
});

describe('AC3 — GET /ports/available', () => {
  it('rejects an unauthenticated request with 401', async () => {
    const { app } = buildApp({ dockerManager: dockerManagerStub() });
    const res = await request(app).get('/ports/available');
    expect(res.status).toBe(401);
  });

  it('returns 503 when Docker is unavailable', async () => {
    const dockerManager = dockerManagerStub('unavailable');
    const { app } = buildApp({ dockerManager });

    const res = await request(app).get('/ports/available').set('Cookie', adminCookie());

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
  });

  it('returns the first free port in the requested range', async () => {
    const listContainers = vi.fn().mockResolvedValue([
      { Ports: [{ PublicPort: 8000 }] },
      { Ports: [{ PublicPort: 8001 }] },
    ]);
    const dockerManager = dockerManagerStub('available', listContainers);
    const { app } = buildApp({ dockerManager });

    const res = await request(app)
      .get('/ports/available?start=8000&end=8005')
      .set('Cookie', adminCookie());

    expect(res.status).toBe(200);
    expect(res.body.availablePort).toBe(8002);
  });

  it('returns 404 when the range is fully exhausted', async () => {
    const listContainers = vi.fn().mockResolvedValue([{ Ports: [{ PublicPort: 8000 }] }]);
    const dockerManager = dockerManagerStub('available', listContainers);
    const { app } = buildApp({ dockerManager });

    const res = await request(app)
      .get('/ports/available?start=8000&end=8000')
      .set('Cookie', adminCookie());

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/No available ports/);
  });

  it('maps a degraded docker error to 503 and a plain error to 500', async () => {
    const degradedErr = Object.assign(new Error('docker degraded'), { dockerStatus: 'degraded' });
    const degradedMgr = dockerManagerStub('available');
    degradedMgr.executeWithRetry.mockRejectedValueOnce(degradedErr);
    const { app: degradedApp } = buildApp({ dockerManager: degradedMgr });

    const degradedRes = await request(degradedApp)
      .get('/ports/available')
      .set('Cookie', adminCookie());
    expect(degradedRes.status).toBe(503);

    const plainMgr = dockerManagerStub('available');
    plainMgr.executeWithRetry.mockRejectedValueOnce(new Error('boom'));
    const { app: plainApp } = buildApp({ dockerManager: plainMgr });

    const plainRes = await request(plainApp)
      .get('/ports/available')
      .set('Cookie', adminCookie());
    expect(plainRes.status).toBe(500);
  });
});
