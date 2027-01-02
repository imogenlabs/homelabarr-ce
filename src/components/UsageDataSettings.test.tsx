import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const api = vi.hoisted(() => ({ getInstance: vi.fn(), setAnalytics: vi.fn() }));
const analytics = vi.hoisted(() => ({ analyticsAvailable: vi.fn(), resumeAnalytics: vi.fn(), stopAnalytics: vi.fn() }));
vi.mock('../lib/api', () => api);
vi.mock('../lib/analytics', () => analytics);
import { UsageDataSettings } from './UsageDataSettings';

beforeEach(() => {
  vi.resetAllMocks();
  analytics.analyticsAvailable.mockReturnValue(true);
  api.getInstance.mockResolvedValue({ install: 'i-1', demo: false });
});

describe('UsageDataSettings', () => {
  it('turns usage data off and on again', async () => {
    render(<UsageDataSettings />);
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(api.setAnalytics).toHaveBeenLastCalledWith(false);
    expect(analytics.stopAnalytics).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Usage data is off')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(api.setAnalytics).toHaveBeenLastCalledWith(true);
    expect(analytics.resumeAnalytics).toHaveBeenCalledWith(api.getInstance);
    expect(screen.getByText('Usage data is on')).toBeInTheDocument();
  });

  it('keeps showing the truth when saving fails', async () => {
    api.setAnalytics.mockRejectedValue(new Error('No connection'));
    render(<UsageDataSettings />);
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(screen.getByRole('alert')).toHaveTextContent('No connection');
    expect(screen.getByText('Usage data is on')).toBeInTheDocument();
    expect(analytics.stopAnalytics).not.toHaveBeenCalled();
  });

  it('does not call a setting it could not read "off"', async () => {
    api.getInstance.mockResolvedValueOnce({ install: null, demo: false, unknown: true });
    render(<UsageDataSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('not known');
    expect(screen.queryByText('Usage data is off')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /turn/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Usage data is on')).toBeInTheDocument();
  });

  it('says when the server setting turned it off, and offers no button', () => {
    analytics.analyticsAvailable.mockReturnValue(false);
    render(<UsageDataSettings />);
    expect(screen.getByText('Usage data is off')).toBeInTheDocument();
    expect(screen.getByText('ANALYTICS=off')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('cannot be changed in the demo', async () => {
    api.getInstance.mockResolvedValue({ install: 'demo', demo: true });
    render(<UsageDataSettings />);
    expect(await screen.findByText(/public demo/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
