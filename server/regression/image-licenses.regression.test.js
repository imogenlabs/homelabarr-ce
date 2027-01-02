import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// The backend image holds the Apache-2.0 catalogue and Docker Compose as well as our MIT code.
// Its label is written in two places, and the build's wins, so they must agree (HLCE-431).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const label = (text) => [...text.matchAll(/image\.licenses="?([^"\n]+)"?/g)].map(m => m[1]);

describe('image licenses', () => {
  it('labels the frontend MIT and the backend MIT AND Apache-2.0', () => {
    expect(label(read('Dockerfile'))).toEqual(['MIT']);
    expect(label(read('Dockerfile.backend'))).toEqual(['MIT AND Apache-2.0']);
    expect(label(read('.github/workflows/docker-build-push.yml'))).toEqual(['MIT', 'MIT AND Apache-2.0']);
  });

  it('copies our license and Docker Compose\'s into the images', () => {
    expect(read('Dockerfile')).toMatch(/^COPY LICENSE /m);
    expect(read('Dockerfile.backend')).toMatch(/^COPY LICENSE /m);
    expect(read('Dockerfile.backend')).toMatch(/^COPY --from=compose \/src\/LICENSE \/src\/NOTICE /m);
  });
});
