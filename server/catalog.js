// The app catalogue: the public Eight.ly catalogue (imogenlabs/eightly-templates). The user's
// own templates in apps/myapps are read by the CLI bridge as before.
//
// The catalogue keeps one folder per app: <group>/<subcategory>/<app>/ holding
// docker-compose.yml, metadata.json and an icon. Its groups become the category tabs and its
// subcategories the headings inside them. An app's id is its folder name, which is unique
// across the catalogue. Templates are read as they are; fixes go to the catalogue itself.
import fs from 'fs';
import path from 'path';

export const CATALOG_REPOSITORY = 'imogenlabs/eightly-templates';

const ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const ICON_RE = /^icon\.(webp|png|svg|jpe?g)$/i;

// Display names for the catalogue's groups. A group missing here still shows, titled from its
// folder name.
const GROUP_LABELS = {
  ai: 'AI',
  backup: 'Backup',
  cloud: 'Cloud',
  crypto: 'Crypto',
  downloaders: 'Downloaders',
  'game-servers': 'Game Servers',
  'home-automation': 'Home Automation',
  media: 'Media',
  'media-video': 'Movies & TV',
  network: 'Network',
  other: 'Other',
  productivity: 'Productivity',
  security: 'Security',
  tools: 'Tools',
  myapps: 'My Apps',
};

// Eight.ly OS display names that cannot be inferred from the folder ID.
const SUBCATEGORY_LABELS = {
  'ai-image': 'Image Generation',
  'ai-llm': 'Language Models',
  'ai-music': 'Music Generation',
  'ai-tools': 'AI Tools',
  'bk-cloud': 'Cloud Backup',
  'bk-database': 'Database Backup',
  'bk-disaster': 'Disaster Recovery',
  'bk-snapshot': 'Snapshots',
  'cl-photo': 'Photos',
  'cl-transfer': 'File Transfer',
  'dl-managers': 'Download Managers',
  'gs-fps': 'Shooters',
  'gs-management': 'Server Management',
  'gs-rpg': 'Role-Playing',
  'mv-pvr': 'DVR & Recording',
  'mv-streaming': 'Media Servers',
  'arr-tools': '*arr Tools',
  'comics-manga': 'Comics & Manga',
  'companions': 'Companion Tools',
  'podcasts-audiobooks': 'Podcasts & Audiobooks',
  'tracking-sync': 'Watch Tracking',
  'vpn-privacy': 'VPN & Privacy',
  'ot-health': 'Health & Fitness',
  'ot-misc': 'Miscellaneous',
  'calendar-contacts': 'Calendar & Contacts',
  'crm-hr': 'CRM & HR',
  'notes-wikis': 'Notes & Wikis',
  'office-docs': 'Office & Documents',
  'surveys-forms': 'Surveys & Forms',
  'sec-ad-block': 'Ad Blocking',
  'sec-auth': 'Authentication',
  'sec-certs': 'Certificates',
  'sec-network': 'Network Security',
  'dev-tools': 'Developer Tools',
  'status-uptime': 'Uptime Monitoring',
};

// Subcategory folders carry a short group prefix (ai-llm, dl-torrent, mv-pvr) or the group's
// own name (media-other, tools-other). Both are dropped from the heading.
const SUB_PREFIXES = ['ai', 'bk', 'cl', 'cr', 'dl', 'gs', 'ha', 'mv', 'ot', 'sec'];
const UPPER = new Set(['ai', 'llm', 'pvr', 'mqtt', 'dns', 'vpn', 'fps', 'rpg', 'crm', 'hr']);

function titleWords(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => (UPPER.has(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function groupLabel(group) {
  return GROUP_LABELS[group] || titleWords(group);
}

export function subcategoryLabel(group, sub) {
  if (Object.hasOwn(SUBCATEGORY_LABELS, sub)) return SUBCATEGORY_LABELS[sub];
  let rest = sub;
  const [first, ...others] = sub.split('-');
  if (others.length && (SUB_PREFIXES.includes(first) || first === group || first === 'tools')) {
    rest = others.join('-');
  }
  return titleWords(rest);
}

// Listing text is shown as written, except that a ${NAME} setting reference reads as NAME:
// the dashboard never shows a raw template variable.
function listingText(value) {
  return typeof value === 'string' && value.trim() ? value.replace(/\$\{([A-Za-z0-9_]+)[^}]*\}/g, '$1') : null;
}

function byLabel(a, b) {
  return a.label.localeCompare(b.label, 'en');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function dirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Read the catalogue.
 *
 * @param {object} opts
 * @param {string} opts.catalogRoot  folder holding the catalogue's groups
 * @param {(msg: string, extra?: object) => void} [opts.warn]
 * @returns {{ apps: Map<string, object>, groups: object[], release: string|null, commit: string|null }}
 */
export function loadCatalog({ catalogRoot, warn = () => {} }) {
  const apps = new Map();
  const groups = [];

  for (const group of dirs(catalogRoot)) {
    const subcategories = [];
    for (const sub of dirs(path.join(catalogRoot, group))) {
      let count = 0;
      for (const name of dirs(path.join(catalogRoot, group, sub))) {
        const folder = path.join(catalogRoot, group, sub, name);
        const composePath = path.join(folder, 'docker-compose.yml');
        if (!fs.existsSync(composePath)) continue;
        if (!ID_RE.test(name)) {
          warn('Skipped a catalogue folder with an unusable name', { folder });
          continue;
        }
        if (apps.has(name)) {
          warn('Skipped a catalogue app whose name is already taken', { folder, id: name });
          continue;
        }
        try {
          const meta = readJson(path.join(folder, 'metadata.json')) || {};
          const icon = fs.readdirSync(folder).find((f) => ICON_RE.test(f));
          apps.set(name, {
            id: name,
            name,
            group,
            subcategory: sub,
            composePath,
            iconPath: icon ? path.join(folder, icon) : null,
            displayName: listingText(meta.displayName),
            description: listingText(meta.description),
            projectUrl: typeof meta.projectUrl === 'string' && /^https?:\/\//.test(meta.projectUrl) ? meta.projectUrl : null,
            sourcePath: `${group}/${sub}/${name}`,
            // Retired by the catalogue: not offered, but kept here so an app someone already
            // runs can still be stopped, removed and have its logs read.
            retired: meta.deprecated === true,
          });
          if (meta.deprecated !== true) count++;
        } catch (error) {
          warn('Skipped an unreadable catalogue folder', { folder, error: error.message });
        }
      }
      if (count) subcategories.push({ id: sub, label: subcategoryLabel(group, sub) });
    }
    if (subcategories.length) groups.push({ id: group, label: groupLabel(group), subcategories: subcategories.sort(byLabel) });
  }

  const lock = readJson(path.join(catalogRoot, '.catalog-lock.json'));
  return { apps, groups: groups.sort(byLabel), release: lock?.release || null, commit: lock?.commit || null };
}

// Where a catalogue app's folder lives on GitHub, for "Suggest a fix".
export function sourceUrl(sourcePath) {
  return sourcePath ? `https://github.com/${CATALOG_REPOSITORY}/tree/main/${sourcePath}` : null;
}
