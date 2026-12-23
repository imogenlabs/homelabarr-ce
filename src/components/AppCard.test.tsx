// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Home } from 'lucide-react';
import { AppCard } from './AppCard';
import type { AppTemplate, CLIApplication } from '../types';

// HLCE-335: a catalog app shows its own icon, served by the backend.

function makeApp(cli: Partial<CLIApplication> = {}): AppTemplate {
  return {
    id: 'sonarr',
    name: 'Sonarr',
    description: 'Smart PVR for TV shows.',
    category: 'media',
    logo: Home,
    deploymentModes: ['local'],
    _cliApp: { id: 'sonarr', category: 'media-video', image: 'lscr.io/linuxserver/sonarr', ...cli },
  } as AppTemplate;
}

describe('AppCard icon', () => {
  it('keeps a light tile behind a popular app whose logo is black', () => {
    const { rerender } = render(<AppCard app={makeApp()} onDeploy={vi.fn()} />);
    expect(screen.getByAltText('Sonarr icon').parentElement).toHaveClass('bg-zinc-100');
    rerender(<AppCard app={{ ...makeApp(), id: 'plex', name: 'Plex' }} onDeploy={vi.fn()} />);
    expect(screen.getByAltText('Plex icon').parentElement).toHaveClass('bg-secondary');
  });

  it('loads a catalog app icon from the API, lazily', () => {
    render(<AppCard app={makeApp({ iconUrl: '/applications/sonarr/icon' })} onDeploy={vi.fn()} />);
    const img = screen.getByAltText('Sonarr icon');
    expect(img.getAttribute('src')).toMatch(/\/applications\/sonarr\/icon$/);
    expect(img).toHaveAttribute('loading', 'lazy');
  });

  it('falls back to the bundled icon, then the CDN, when the catalog icon fails', () => {
    render(<AppCard app={makeApp({ iconUrl: '/applications/sonarr/icon' })} onDeploy={vi.fn()} />);
    const img = screen.getByAltText('Sonarr icon') as HTMLImageElement;
    fireEvent.error(img);
    expect(img.getAttribute('src')).not.toMatch(/\/applications\/sonarr\/icon$/);
    expect(img.dataset.triedLocal).toBe('1');
    fireEvent.error(img);
    expect(img.getAttribute('src')).toMatch(/^https:\/\/cdn\.jsdelivr\.net\//);
  });

  it('uses the bundled icon for an app without a catalog icon', () => {
    render(<AppCard app={makeApp()} onDeploy={vi.fn()} />);
    expect(screen.getByAltText('Sonarr icon').getAttribute('src')).not.toMatch(/\/applications\//);
  });
});

it('shows the catalog label instead of the folder ID on a card', () => {
  render(<AppCard app={{ ...makeApp(), categoryLabel: 'Movies & TV' }} onDeploy={vi.fn()} />);
  expect(screen.getByText('Movies & TV')).toBeInTheDocument();
  expect(screen.queryByText('media-video')).not.toBeInTheDocument();
});
