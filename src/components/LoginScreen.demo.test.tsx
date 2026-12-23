// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ login: vi.fn() }) }));
vi.mock('../contexts/NotificationContext', () => ({ useNotifications: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('../lib/demo', () => ({ isDemo: vi.fn(), forgetDemoSignOut: vi.fn() }));

import { forgetDemoSignOut, isDemo } from '../lib/demo';
import { LoginScreen } from './LoginScreen';

const reload = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', { configurable: true, writable: true, value: { ...window.location, reload } });
});

it('offers one button back into the demo', async () => {
  vi.mocked(isDemo).mockResolvedValue(true);
  render(<LoginScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Open the demo' }));
  expect(forgetDemoSignOut).toHaveBeenCalled();
  expect(reload).toHaveBeenCalled();
});

it('shows no demo button on a normal install', async () => {
  vi.mocked(isDemo).mockResolvedValue(false);
  render(<LoginScreen />);
  await vi.waitFor(() => expect(isDemo).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Open the demo' })).not.toBeInTheDocument();
});

it('tells the truth about usage data', () => {
  vi.mocked(isDemo).mockResolvedValue(false);
  render(<LoginScreen />);
  expect(screen.queryByText(/no telemetry/i)).not.toBeInTheDocument();
  expect(screen.getByText(/anonymous usage data unless you turn it off/i)).toBeInTheDocument();
});

it('finds out it is the demo once the server answers again after a reset', async () => {
  vi.useFakeTimers();
  vi.mocked(isDemo).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(true);
  render(<LoginScreen />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByRole('button', { name: 'Open the demo' })).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(screen.getByRole('button', { name: 'Open the demo' })).toBeInTheDocument();
  vi.useRealTimers();
});
