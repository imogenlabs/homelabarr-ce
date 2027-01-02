import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// A download service that turns people away for a minute must not fail the
// one-line install. Runs the installer's own functions with a stand-in docker.
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const script = read('install-remote.sh');
const part = (name) => script.match(new RegExp(`^${name}\\(\\) \\{(?:.*\\}$|[\\s\\S]*?^\\})`, 'm'))[0];

function install(failures) {
  const run = spawnSync('bash', ['-c', `
    set -euo pipefail
    ${part('step')}
    ${part('fail')}
    ${part('compose')}
    ${part('download')}
    tries=0
    docker() { tries=$((tries + 1)); ((tries > ${failures})) || { echo "registry says no" >&2; return 1; }; }
    sleep() { echo "waited $1"; }
    download
    echo "done after $tries"
  `], { encoding: 'utf8' });
  return { code: run.status, out: run.stdout + run.stderr };
}

describe('the one-line installer downloads', () => {
  it('goes straight on when the first try works', () => {
    const { code, out } = install(0);
    expect(code).toBe(0);
    expect(out).toContain('done after 1');
    expect(out).not.toContain('waited');
  });

  it('waits and tries again after a failure', () => {
    const { code, out } = install(3);
    expect(code).toBe(0);
    expect(out).toContain('done after 4');
    expect(out.match(/waited \d+/g)).toEqual(['waited 10', 'waited 30', 'waited 60']);
  });

  it('stops with a plain reason when every try fails', () => {
    const { code, out } = install(99);
    expect(code).toBe(1);
    expect(out).toContain('registry says no');
    expect(out).toContain('run the same command again');
    expect(out).not.toContain('done after');
  });
});

it('gets the socket proxy straight from its registry, pinned by digest', () => {
  expect(read('homelabarr.yml')).toMatch(/image: ghcr\.io\/linuxserver\/socket-proxy:[\d.]+@sha256:[0-9a-f]{64}/);
});
