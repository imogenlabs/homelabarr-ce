import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// HLCE-435: the usage data switch. Env must be set before auth.js is imported.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hlce-settings-'));
Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), DB_PATH: ':memory:', CONFIG_DIR: tmp, DATA_DIR: tmp,
  AUDIT_DIR: path.join(tmp, 'audit'), SECRET_ROOT: path.join(tmp, 'no-secrets'), BCRYPT_COST: '4', RATE_LIMIT_DISABLED: 'true',
});

let request, app, generateToken, audit, logActivity;

beforeAll(async () => {
  request = (await import('supertest')).default;
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const auth = await import('../auth.js');
  generateToken = auth.generateToken;
  audit = vi.fn();
  logActivity = vi.fn();
  app = express();
  app.use(express.json());
  app.use(cookieParser());
  const deps = { requireAuth: auth.requireAuth, requireRole: auth.requireRole, audit, logActivity, getRequestMeta: () => ({}), envConfig: {}, networkConfig: {} };
  app.use((await import('./settings.js')).default(deps));
  app.use((await import('./health.js')).default(deps));
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => { delete process.env.DEMO_MODE; });

const as = (role) => `hl_session=${generateToken({ id: `u-${role}`, username: role, role })}`;
const put = (role, body) => {
  const r = request(app).put('/settings/analytics');
  return (role ? r.set('Cookie', as(role)) : r).send(body);
};
const install = async () => (await request(app).get('/health')).body.install;

describe('PUT /settings/analytics', () => {
  it('off: /health gives no install id, so no page sends anything; on: the same id is back', async () => {
    const id = await install();
    expect(id).toEqual(expect.any(String));
    expect((await put('admin', { enabled: false })).body).toEqual({ enabled: false });
    expect(await install()).toBeNull();
    expect((await put('admin', { enabled: true })).status).toBe(200);
    expect(await install()).toBe(id);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ event: 'settings.analytics', actor: 'admin', meta: { enabled: false } }));
    expect(logActivity.mock.calls.map(([e]) => e.action)).toEqual(['usage_data_off', 'usage_data_on']);
  });

  it.each([[null, 401], ['user', 403]])('refuses %s', async (role, status) => {
    expect((await put(role, { enabled: false })).status).toBe(status);
    expect(await install()).not.toBeNull();
  });

  it('refuses anything but true or false', async () => {
    for (const enabled of ['false', 0, undefined]) expect((await put('admin', { enabled })).status).toBe(400);
    expect(await install()).not.toBeNull();
  });

  it('cannot be changed in the public demo', async () => {
    process.env.DEMO_MODE = 'true';
    expect((await put('admin', { enabled: false })).body.code).toBe('demo_mode');
    expect(await install()).toBe('demo');
  });
});
