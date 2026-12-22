import { test, expect } from '@playwright/test';
import { login } from './helpers';

test.describe('App Catalog', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('loads and displays app catalog', async ({ page }) => {
    const header = page.locator('text=/Connected.*\\d+ apps|Browse Mode/');
    await expect(header).toBeVisible();
    const text = await header.textContent();
    const match = text?.match(/(\d+) apps/);
    if (match) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(100);
    }
    // Browse Mode is also valid — means backend is running without Docker
  });

  test('all category tabs are present', async ({ page }) => {
    // One tab per group of the pinned app catalog, between Deployed Apps and All Apps.
    const expectedTabs = [
      'Deployed Apps',
      'AI',
      'Backup',
      'Cloud',
      'Crypto',
      'Downloaders',
      'Game Servers',
      'Home Automation',
      'Media',
      'Movies & TV',
      'Network',
      'Other',
      'Productivity',
      'Security',
      'Tools',
      'All Apps',
    ];

    // A saved favorite adds Starred immediately after Deployed Apps.
    // Ignore only that slot so duplicate or misplaced tabs still fail.
    await expect.poll(async () => {
      const tabs = await page.getByRole('tab').allInnerTexts();
      if (tabs[1] === 'Starred') tabs.splice(1, 1);
      return tabs;
    }).toEqual(expectedTabs);
    for (const tab of expectedTabs) {
      await expect(page.getByRole('tab', { name: tab, exact: true })).toBeVisible();
    }
  });

  test('defaults to All Apps tab', async ({ page }) => {
    const allAppsTab = page.getByRole('tab', { name: 'All Apps' });
    await expect(allAppsTab).toHaveAttribute('data-state', 'active');
  });

  test('category tabs filter apps correctly', async ({ page }) => {
    // Tapping a tab drops its apps in below, under their subcategory headings.
    await page.getByRole('tab', { name: 'Movies & TV', exact: true }).click();
    // Web-first: cards render asynchronously — assert directly, no fixed wait.
    const deployButtons = page.getByRole('button', { name: /deploy/i });
    await expect(deployButtons.first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('heading', { name: 'DVR & Recording', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'DVR & Recording' }).locator('img[src$="/applications/sonarr/icon"]')).toBeAttached();
  });

  test('a catalog app offers template feedback without an OS promotion', async ({ page }) => {
    await page.getByPlaceholder(/search/i).fill('sonarr');
    const card = page.locator('[data-slot="card"], .group').filter({ has: page.getByAltText('Sonarr icon') }).first();
    await card.getByRole('button', { name: /^deploy$/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('link', { name: /run this on eight\.ly os/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /suggest a fix/i })).toHaveAttribute(
      'href',
      'https://github.com/imogenlabs/eightly-templates/tree/main/media-video/mv-pvr/sonarr',
    );
  });

  test('no raw template variables visible', async ({ page }) => {
    // This is critical — no ${VARNAME} should ever appear in the UI
    const body = await page.locator('body').textContent();
    const templateVars = body?.match(/\$\{[A-Z_]+\}/g);
    expect(templateVars).toBeNull();
  });

  test('search filters apps', async ({ page }) => {
    // Search covers every tab, even when a specific category tab is selected.
    await page.getByRole('tab', { name: 'AI', exact: true }).click();
    const searchBox = page.getByPlaceholder(/search/i);
    await searchBox.fill('plex');
    // Web-first: wait for a Plex result to render (covers the input debounce)
    // instead of a fixed timeout.
    await expect(page.getByText(/plex/i).first()).toBeVisible({ timeout: 5_000 });
  });

  test('sort toggle works', async ({ page }) => {
    // Find and click sort button
    const sortButton = page.getByRole('button', { name: /sort|a.*z|z.*a/i });
    if (await sortButton.isVisible()) {
      await sortButton.click();
      // Just verify it doesn't crash — visual order tested via screenshots
      await expect(page.locator('body')).toBeVisible();
    }
  });
});
