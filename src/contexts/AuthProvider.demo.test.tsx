// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../lib/api', () => ({ apiFetch: vi.fn(), apiFetchRaw: vi.fn() }));
vi.mock('../lib/demo', () => ({ demoSignIn: vi.fn(), rememberDemoSignOut: vi.fn() }));

import { apiFetch, apiFetchRaw } from '../lib/api';
import { demoSignIn, rememberDemoSignOut } from '../lib/demo';
import { useAuth } from './AuthContext';
import { AuthProvider } from './AuthProvider';

const visitor = { id: '1', username: 'admin', email: '', role: 'admin' as const, lastLogin: null };

function Show() {
  const { user, loading, logout } = useAuth();
  return <button onClick={logout}>{loading ? 'loading' : user?.username ?? 'signed out'}</button>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiFetch).mockResolvedValue({ ok: true } as Response);
  vi.mocked(apiFetchRaw).mockResolvedValue({ ok: false, status: 401 } as Response);
  vi.mocked(demoSignIn).mockResolvedValue(visitor);
});

it('opens the demo signed in', async () => {
  render(<AuthProvider><Show /></AuthProvider>);
  expect(await screen.findByText('admin')).toBeInTheDocument();
});

it('signs the visitor back in when a demo reset ends the session', async () => {
  render(<AuthProvider><Show /></AuthProvider>);
  await screen.findByText('admin');
  act(() => { window.dispatchEvent(new CustomEvent('hl-session-dead')); });
  await waitFor(() => expect(demoSignIn).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('admin')).toBeInTheDocument();
});

it('remembers a sign-out', async () => {
  render(<AuthProvider><Show /></AuthProvider>);
  const button = await screen.findByText('admin');
  await act(async () => { button.click(); });
  // Before the server is told, so a sign-in already on its way cannot undo it.
  expect(vi.mocked(rememberDemoSignOut).mock.invocationCallOrder[0])
    .toBeLessThan(vi.mocked(apiFetch).mock.invocationCallOrder[0]);
  expect(await screen.findByText('signed out')).toBeInTheDocument();
});
