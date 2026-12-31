import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Apps come from the catalogue. apps/ holds only the user's own folder, so an app bundled
// here would never be offered (HLCE-423).
const appsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps');

describe('apps/', () => {
  it('has no app folders besides the user\'s own', () => {
    const folders = fs.readdirSync(appsDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => d.name);
    expect(folders).toEqual(['myapps']);
  });
});
