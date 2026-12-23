// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ apiFetchRaw: vi.fn(), getInstance: vi.fn() }));

import { apiFetchRaw, getInstance } from './api';
import { demoSignIn, forgetDemoSignOut, isDemo, rememberDemoSignOut } from './demo';

const visitor = { id: '1', username: 'admin' };
const reply = (ok: boolean, body: unknown = {}) => ({ ok, json: async () => body }) as unknown as Response;

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.mocked(getInstance).mockResolvedValue({ demo: true, install: 'demo' });
  vi.mocked(apiFetchRaw).mockResolvedValue(reply(true, { user: visitor }));
});

describe('demoSignIn', () => {
  it('signs in on the demo', async () => {
    expect(await demoSignIn()).toEqual(visitor);
    expect(apiFetchRaw).toHaveBeenCalledWith('/auth/demo', { method: 'POST' });
  });

  it('never asks a normal install', async () => {
    vi.mocked(getInstance).mockResolvedValue({ demo: false, install: 'abc' });
    expect(await demoSignIn()).toBeNull();
    expect(apiFetchRaw).not.toHaveBeenCalled();
  });

  it('respects a sign-out until the visitor opens the demo again', async () => {
    rememberDemoSignOut();
    expect(await demoSignIn()).toBeNull();
    expect(apiFetchRaw).not.toHaveBeenCalled();
    forgetDemoSignOut();
    expect(await demoSignIn()).toEqual(visitor);
  });

  it('ends the session it started when the visitor signs out meanwhile', async () => {
    vi.mocked(apiFetchRaw).mockImplementation(async (path) => {
      if (path === '/auth/demo') rememberDemoSignOut();
      return reply(true, { user: visitor });
    });
    expect(await demoSignIn()).toBeNull();
    expect(apiFetchRaw).toHaveBeenLastCalledWith('/auth/logout', { method: 'POST' });
  });

  it('falls back to the sign-in page when the server refuses or cannot be reached', async () => {
    vi.mocked(apiFetchRaw).mockResolvedValueOnce(reply(false));
    expect(await demoSignIn()).toBeNull();
    vi.mocked(apiFetchRaw).mockRejectedValueOnce(new Error('offline'));
    expect(await demoSignIn()).toBeNull();
  });
});

describe('isDemo', () => {
  it('says a normal install is not the demo', async () => {
    vi.mocked(getInstance).mockResolvedValue({ demo: false, install: 'abc' });
    expect(await isDemo()).toBe(false);
  });

  it('says it does not know while the server is not answering', async () => {
    vi.mocked(getInstance).mockResolvedValueOnce({ demo: false, install: null });
    expect(await isDemo()).toBeNull();
    vi.mocked(getInstance).mockRejectedValueOnce(new Error('offline'));
    expect(await isDemo()).toBeNull();
  });
});
