import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, screen, fireEvent } from '@testing-library/react';
import { DeploymentProgressModal } from './DeploymentProgressModal';

// A stand-in for the browser's EventSource that lets a test fire named events.
class FakeEventSource {
  static last: FakeEventSource | null = null;
  listeners: Record<string, ((e: MessageEvent) => void)[]> = {};
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, cb: (e: MessageEvent) => void) {
    (this.listeners[type] ||= []).push(cb);
  }
  close() {}
  fire(type: string, data: unknown) {
    for (const cb of this.listeners[type] || []) {
      cb({ data: JSON.stringify(data) } as MessageEvent);
    }
  }
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DeploymentProgressModal', () => {
  // HLCE-368: a failed deploy sends an error event and then a completion event.
  // The dashboard must hear about it once, with the reason, so the notice can
  // say what went wrong (e.g. the AppArmor instruction) instead of a generic hint.
  it('reports a failed deploy once, carrying the reason', () => {
    const onComplete = vi.fn();
    render(<DeploymentProgressModal deploymentId="dep1" appId="system-test" isOpen onComplete={onComplete} />);
    const es = FakeEventSource.last!;

    act(() => {
      es.fire('error', { deploymentId: 'dep1', error: 'run sudo bash scripts/install-apparmor.sh' });
      es.fire('deployment-complete', { deploymentId: 'dep1', success: false, summary: { error: 'run sudo bash scripts/install-apparmor.sh' } });
    });

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(false, { error: 'run sudo bash scripts/install-apparmor.sh' });
  });

  it('ignores events for another deployment', () => {
    const onComplete = vi.fn();
    render(<DeploymentProgressModal deploymentId="dep1" appId="system-test" isOpen onComplete={onComplete} />);

    act(() => {
      FakeEventSource.last!.fire('deployment-complete', { deploymentId: 'other', success: true });
    });

    expect(onComplete).not.toHaveBeenCalled();
  });

  it('shows why an app failed, with its last messages', () => {
    render(<DeploymentProgressModal deploymentId="dep1" appId="plex" isOpen />);
    act(() => {
      FakeEventSource.last!.fire('error', { deploymentId: 'dep1', error: 'plex keeps stopping.', log: ['cannot open /config', 'exiting'] });
    });
    expect(screen.getByText('plex keeps stopping.')).toBeInTheDocument();
    expect(screen.getByText(/cannot open \/config/)).toHaveTextContent('exiting');
  });

  it('makes the address of a guide clickable, without the dot after it', () => {
    render(<DeploymentProgressModal deploymentId="dep1" appId="plex" isOpen />);
    act(() => {
      FakeEventSource.last!.fire('error', { deploymentId: 'dep1', error: 'Set it up first: https://wiki.example.com/guide/.' });
    });
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://wiki.example.com/guide/');
  });

  it('shows a warning step without calling the deploy failed', () => {
    render(<DeploymentProgressModal deploymentId="dep1" appId="plex" isOpen />);
    act(() => {
      FakeEventSource.last!.fire('deployment-step', { deploymentId: 'dep1', step: 'verify', status: 'warning', message: 'Started, and still getting ready.', details: {} });
    });
    expect(screen.getByText('Started, and still getting ready.')).toBeInTheDocument();
    expect(screen.queryByText('{}')).not.toBeInTheDocument();
    expect(screen.queryByText('Deployment Failed')).not.toBeInTheDocument();
  });

  it('survives a dropped connection', () => {
    render(<DeploymentProgressModal deploymentId="dep1" appId="plex" isOpen />);
    act(() => { FakeEventSource.last!.listeners.error.forEach(cb => cb({} as MessageEvent)); });
    expect(screen.queryByText('Deployment Failed')).not.toBeInTheDocument();
  });

  it('says whether the deploy goes on in the background when it closes', () => {
    const onClose = vi.fn();
    render(<DeploymentProgressModal deploymentId="dep1" appId="plex" isOpen onClose={onClose} />);
    fireEvent.click(screen.getByText('Run in Background'));
    expect(onClose).toHaveBeenLastCalledWith(false);
    act(() => { FakeEventSource.last!.fire('deployment-complete', { deploymentId: 'dep1', success: true }); });
    fireEvent.click(screen.getByText('Close'));
    expect(onClose).toHaveBeenLastCalledWith(true);
  });
});
