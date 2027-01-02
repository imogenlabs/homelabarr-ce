import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// People run :latest. A merge to main must not move it; only a release may (HLCE-433).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const workflow = read('.github/workflows/docker-build-push.yml');

describe('what moves :latest', () => {
  it('is the newest release, for both images', () => {
    const rules = [...workflow.matchAll(/type=raw,value=latest,(.*)/g)].map(m => m[1]);
    expect(rules).toEqual(Array(2).fill("enable=${{ needs.target.outputs.newest == 'true' }}"));
    expect(workflow).not.toContain('is_default_branch');
    expect(workflow.match(/flavor: latest=false/g)).toHaveLength(2);
  });

  it('builds and labels what the first job picked, also on the weekly run', () => {
    expect(workflow.match(/ref: \$\{\{ needs\.target\.outputs\.ref \}\}/g)).toHaveLength(2);
    expect(workflow).toMatch(/= schedule \]; then\n\s+ref=refs\/tags\/\$\(gh api .*releases\/latest/);
  });

  it('lets an install choose its version, the same for both images', () => {
    expect(read('homelabarr.yml').match(/imogenlabs\/homelabarr-\w+:\S+/g)).toEqual([
      'imogenlabs/homelabarr-frontend:${HOMELABARR_VERSION:-latest}',
      'imogenlabs/homelabarr-backend:${HOMELABARR_VERSION:-latest}',
    ]);
  });
});
