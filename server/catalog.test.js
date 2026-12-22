import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadCatalog, groupLabel, subcategoryLabel, sourceUrl, CATALOG_REPOSITORY } from './catalog.js';

// HLCE-335: the importer for the public app catalogue (one folder per app:
// group/subcategory/app/ with docker-compose.yml, metadata.json and an icon).

let root;

function app(rel, { compose = 'services:\n  web:\n    image: nginx:1\n', meta, icon } = {}) {
  const dir = path.join(root, rel);
  fs.mkdirSync(dir, { recursive: true });
  if (compose !== null) fs.writeFileSync(path.join(dir, 'docker-compose.yml'), compose);
  if (meta !== undefined) fs.writeFileSync(path.join(dir, 'metadata.json'), typeof meta === 'string' ? meta : JSON.stringify(meta));
  if (icon) fs.writeFileSync(path.join(dir, icon), 'x');
  return dir;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-test-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('loadCatalog', () => {
  it('reads each app folder with its group, subcategory, metadata and icon', () => {
    app('media-video/mv-pvr/sonarr', {
      meta: { displayName: 'Sonarr', description: 'TV shows.', projectUrl: 'https://sonarr.tv' },
      icon: 'icon.webp',
    });
    const { apps, groups } = loadCatalog({ catalogRoot: root });

    expect(apps.size).toBe(1);
    const sonarr = apps.get('sonarr');
    expect(sonarr).toMatchObject({
      id: 'sonarr',
      name: 'sonarr',
      group: 'media-video',
      subcategory: 'mv-pvr',
      displayName: 'Sonarr',
      description: 'TV shows.',
      projectUrl: 'https://sonarr.tv',
      sourcePath: 'media-video/mv-pvr/sonarr',
    });
    expect(sonarr.composePath).toBe(path.join(root, 'media-video/mv-pvr/sonarr/docker-compose.yml'));
    expect(sonarr.iconPath).toBe(path.join(root, 'media-video/mv-pvr/sonarr/icon.webp'));
    expect(groups).toEqual([
      { id: 'media-video', label: 'Movies & TV', subcategories: [{ id: 'mv-pvr', label: 'DVR & Recording' }] },
    ]);
  });

  it('lists groups and subcategories in label order, leaving out empty ones', () => {
    app('tools/dashboards/homepage');
    app('ai/ai-llm/ollama');
    app('ai/ai-image/fooocus');
    fs.mkdirSync(path.join(root, 'backup/bk-sync'), { recursive: true }); // no apps
    const { groups } = loadCatalog({ catalogRoot: root });

    expect(groups.map(g => g.id)).toEqual(['ai', 'tools']);
    expect(groups[0].subcategories.map(s => s.id)).toEqual(['ai-image', 'ai-llm']);
  });

  it('sorts Other alphabetically and uses display names instead of folder IDs', () => {
    app('ai/ai-other/misc');
    app('ai/ai-tools/assistant');
    app('ai/ai-llm/ollama');
    app('other/ot-maps/maps');
    app('tools/dashboards/homepage');
    const { groups } = loadCatalog({ catalogRoot: root });
    expect(groups.map(g => g.id)).toEqual(['ai', 'other', 'tools']);
    expect(groups[0].subcategories.map(s => s.label)).toEqual(['AI Tools', 'Language Models', 'Other']);
  });

  it('skips a folder without a compose file', () => {
    app('tools/dashboards/empty', { compose: null, meta: { displayName: 'Empty' } });
    app('tools/dashboards/homepage');
    const { apps } = loadCatalog({ catalogRoot: root });
    expect([...apps.keys()]).toEqual(['homepage']);
  });

  it('skips an unreadable app folder and still loads the rest', () => {
    const blocked = app('tools/dashboards/blocked');
    app('tools/dashboards/homepage');
    const orig = fs.readdirSync;
    const spy = vi.spyOn(fs, 'readdirSync').mockImplementation((target, opts) => {
      if (target === blocked) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      return orig(target, opts);
    });
    try {
      const warnings = [];
      const { apps } = loadCatalog({ catalogRoot: root, warn: (msg, extra) => warnings.push({ msg, extra }) });
      expect([...apps.keys()]).toEqual(['homepage']);
      expect(warnings).toHaveLength(1);
      expect(warnings[0].msg).toMatch(/unreadable/);
      expect(warnings[0].extra.folder).toBe(blocked);
    } finally {
      spy.mockRestore();
    }
  });

  it('skips a folder whose name cannot be an app id, and says so', () => {
    app('tools/dashboards/Bad Name');
    const warnings = [];
    const { apps } = loadCatalog({ catalogRoot: root, warn: (msg, extra) => warnings.push({ msg, extra }) });
    expect(apps.size).toBe(0);
    expect(warnings[0].msg).toMatch(/unusable name/);
  });

  it('keeps the first app when two folders share a name, and says so', () => {
    app('ai/ai-llm/dupe', { meta: { displayName: 'First' } });
    app('tools/dev-tools/dupe', { meta: { displayName: 'Second' } });
    const warnings = [];
    const { apps } = loadCatalog({ catalogRoot: root, warn: (msg, extra) => warnings.push({ msg, extra }) });
    expect(apps.get('dupe').displayName).toBe('First');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].msg).toMatch(/already taken/);
    expect(warnings[0].extra.id).toBe('dupe');
  });

  it('tolerates missing or broken metadata and ignores a project link that is not http(s)', () => {
    app('tools/dashboards/nometa');
    app('tools/dashboards/brokenmeta', { meta: '{not json' });
    app('tools/dashboards/oddmeta', { meta: { displayName: 42, description: '', projectUrl: 'javascript:alert(1)' } });
    const { apps } = loadCatalog({ catalogRoot: root });
    for (const id of ['nometa', 'brokenmeta', 'oddmeta']) {
      expect(apps.get(id)).toMatchObject({ displayName: null, description: null, projectUrl: null });
    }
  });

  it('shows a ${NAME} setting reference in listing text as NAME, never raw', () => {
    app('cloud/cl-transfer/webdav', { meta: { displayName: 'WebDAV ${EDITION}', description: 'Set ${USERNAME} and ${PASSWORD:-secret} first.' } });
    const webdav = loadCatalog({ catalogRoot: root }).apps.get('webdav');
    expect(webdav.displayName).toBe('WebDAV EDITION');
    expect(webdav.description).toBe('Set USERNAME and PASSWORD first.');
  });

  it('finds png, svg and jpg icons and ignores other files', () => {
    app('a/x/one', { icon: 'icon.png' });
    app('a/x/two', { icon: 'icon.svg' });
    app('a/x/three', { icon: 'icon.jpg' });
    app('a/x/four', { icon: 'iconography.txt' });
    const { apps } = loadCatalog({ catalogRoot: root });
    expect(path.basename(apps.get('one').iconPath)).toBe('icon.png');
    expect(path.basename(apps.get('two').iconPath)).toBe('icon.svg');
    expect(path.basename(apps.get('three').iconPath)).toBe('icon.jpg');
    expect(apps.get('four').iconPath).toBeNull();
  });

  it('reports the pinned release when the catalogue carries its lock copy', () => {
    app('tools/dashboards/homepage');
    fs.writeFileSync(path.join(root, '.catalog-lock.json'), JSON.stringify({ release: 'catalog-1', commit: 'abc' }));
    expect(loadCatalog({ catalogRoot: root })).toMatchObject({ release: 'catalog-1', commit: 'abc' });
  });

  it('returns an empty catalogue when the folder is missing', () => {
    const result = loadCatalog({ catalogRoot: path.join(root, 'nope') });
    expect(result.apps.size).toBe(0);
    expect(result.groups).toEqual([]);
    expect(result.release).toBeNull();
  });

  it('ignores hidden folders such as .github', () => {
    app('.github/workflows/thing');
    app('tools/dashboards/homepage');
    expect([...loadCatalog({ catalogRoot: root }).apps.keys()]).toEqual(['homepage']);
  });
});

describe('labels', () => {
  it('names the known groups and titles unknown ones from the folder', () => {
    expect(groupLabel('ai')).toBe('AI');
    expect(groupLabel('media-video')).toBe('Movies & TV');
    expect(groupLabel('home-automation')).toBe('Home Automation');
    expect(groupLabel('myapps')).toBe('My Apps');
    expect(groupLabel('brand-new')).toBe('Brand New');
  });

  it('drops the group prefix from subcategory headings', () => {
    expect(subcategoryLabel('ai', 'ai-llm')).toBe('Language Models');
    expect(subcategoryLabel('downloaders', 'dl-torrent')).toBe('Torrent');
    expect(subcategoryLabel('media', 'media-other')).toBe('Other');
    expect(subcategoryLabel('tools', 'tools-other')).toBe('Other');
    expect(subcategoryLabel('security', 'sec-ad-block')).toBe('Ad Blocking');
    expect(subcategoryLabel('media', 'arr-tools')).toBe('*arr Tools');
    expect(subcategoryLabel('network', 'dns')).toBe('DNS');
    expect(subcategoryLabel('productivity', 'crm-hr')).toBe('CRM & HR');
  });
});

describe('sourceUrl', () => {
  it('points at the app folder in the public catalogue', () => {
    expect(sourceUrl('ai/ai-llm/ollama')).toBe(`https://github.com/${CATALOG_REPOSITORY}/tree/main/ai/ai-llm/ollama`);
    expect(sourceUrl(null)).toBeNull();
  });
});
