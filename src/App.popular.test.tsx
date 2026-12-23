// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { getApplicationCatalog } from './lib/api';
import { POPULAR, popularApps } from './data/popular';
import type { AppTemplate } from './types';

// HLCE-418: the dashboard used to open on 13Feet Ladder and a 2048 puzzle.
vi.mock('./contexts/AuthContext', () => ({ useAuth: () => ({ user: { username: 'admin' }, isAuthenticated: true, isAdmin: true, loading: false }) }));
vi.mock('./contexts/NotificationContext', () => ({ useNotifications: () => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('./hooks/useLoading', () => ({ useLoading: () => ({ loading: false, startLoading: vi.fn(), stopLoading: vi.fn() }) }));
vi.mock('./lib/api', () => ({
  deployApp: vi.fn(),
  getContainers: vi.fn().mockResolvedValue({ containers: [] }),
  getApplicationCatalog: vi.fn(),
  getDeploymentModes: vi.fn().mockResolvedValue({ modes: [] }),
  getStars: vi.fn().mockResolvedValue({ stars: [] }),
  starApp: vi.fn(),
  unstarApp: vi.fn(),
}));
vi.mock('./components/AppCard', () => ({ AppCard: ({ app }: { app: AppTemplate }) => <article>{`${app.name}: ${app.description}`}</article> }));
vi.mock('./components/UserMenu', () => ({ UserMenu: () => null }));
vi.mock('./components/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('./components/DeployBlockedBanner', () => ({ DeployBlockedBanner: () => null }));
vi.mock('./components/KnownPasswordBanner', () => ({ KnownPasswordBanner: () => null }));

const app = (id: string, displayName = id) => ({ id, name: id, displayName, description: 'raw', image: 'x', category: 'tools', ports: {}, labels: [], environment: {}, volumes: [], networks: [] });
const serve = (...apps: ReturnType<typeof app>[]) =>
  vi.mocked(getApplicationCatalog).mockResolvedValue({ applications: { tools: apps }, groups: [], source: 'cli' } as never);
const cards = (el: HTMLElement) => within(el).getAllByRole('article').map(card => card.textContent);

describe('popular apps', () => {
  beforeEach(() => serve(app('13feet-ladder', '13Feet Ladder'), app('homeassistant', 'Homeassistant'), app('plex', 'Plex')));

  it('come first when the dashboard opens, with proper names, and stay in the full list', async () => {
    render(<App />);
    expect(cards(await screen.findByRole('region', { name: 'Popular' }))).toEqual([
      'Plex: Organize and stream your media collection.',
      'Home Assistant: Connect devices and automate your home.',
    ]);
    expect(cards(screen.getByRole('region', { name: 'All apps' })).map(text => text?.split(':')[0])).toEqual(['13Feet Ladder', 'Home Assistant', 'Plex']);
  });

  it('make way for search results', async () => {
    render(<App />);
    await screen.findByRole('region', { name: 'Popular' });
    await userEvent.type(screen.getByPlaceholderText(/search apps/i), 'plex');
    expect(screen.queryByRole('region', { name: 'Popular' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('add no headings to a catalog that has none of them', async () => {
    serve(app('mine', 'Mine'));
    render(<App />);
    await screen.findByText('Mine: raw');
    expect(screen.queryByText('Popular')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'All apps' })).not.toBeInTheDocument();
  });

  it('keep their own order and skip the missing ones', () => {
    expect(popularApps([{ id: 'sonarr' }, { id: 'x' }, { id: 'plex' }]).map(a => a.id)).toEqual(['plex', 'sonarr']);
  });

  it('are all installed for real by the featured installs workflow', () => {
    const workflow = readFileSync('.github/workflows/featured-installs.yml', 'utf8');
    for (const id of Object.keys(POPULAR)) expect(workflow).toContain(`app: ${id},`);
  });
});
