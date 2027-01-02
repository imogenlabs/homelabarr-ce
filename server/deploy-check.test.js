import { describe, it, expect, vi } from 'vitest';
import { checkDeploy, DeployCheckError, logText, maskSecrets } from './deploy-check.js';

// A clock the test moves, and containers described by what they look like at each second.
// Each script is [from second, state][]: 'up', 'healthy', 'unhealthy', 'starting',
// 'restarting', 'created', 'exit N', or null when the container is not there.
function world(scripts, { log = '', logsFail = false, env = [], oom = false } = {}) {
  let t = 0;
  const at = (script) => script.filter(([from]) => t / 1000 >= from);
  const inspect = (service) => {
    const past = at(scripts[service]);
    const state = past.at(-1)[1];
    const starts = past.filter(([, s], i) => i === 0 || (past[i - 1][1] === 'restarting' && s !== 'restarting'));
    const code = /^exit (\d+)$/.exec(state)?.[1];
    const Health = ['healthy', 'unhealthy', 'starting'].includes(state) ? { Status: state } : undefined;
    return {
      Id: service, Name: `/${service}`, RestartCount: starts.length - 1, Config: { Env: env, Labels: { 'com.docker.compose.service': service } },
      State: {
        Status: code ? 'exited' : Health || state === 'up' ? 'running' : state, Restarting: state === 'restarting',
        StartedAt: `start-${starts.length}`, ExitCode: Number(code ?? 0), OOMKilled: oom, Health,
      },
    };
  };
  const logs = vi.fn(async () => { if (logsFail) throw new Error('403'); return log; });
  const docker = {
    listContainers: vi.fn(async () => [
      ...Object.keys(scripts).filter(s => at(scripts[s]).at(-1)[1] !== null).map(s => ({ Id: s, Labels: { 'com.docker.compose.service': s } })),
      { Id: 'other', Labels: { 'com.docker.compose.service': 'someone-elses' } },
    ]),
    getContainer: (id) => ({ inspect: async () => inspect(id), logs }),
  };
  const dockerManager = { executeWithRetry: vi.fn(async (operation) => operation(docker)) };
  const said = [];
  const run = (services = Object.keys(scripts), main = services[0]) => checkDeploy(
    { dockerManager, project: 'data', services, main, since: 990, onProgress: m => said.push(m) },
    { now: () => t, sleep: async (ms) => { t += ms; } });
  return { run, said, docker, dockerManager, logs, seconds: () => t / 1000 };
}

const failure = async (w, services) => {
  const error = await w.run(services).then(() => null, e => e);
  expect(error).toBeInstanceOf(DeployCheckError);
  return error;
};

describe('an app that runs', () => {
  it('with a health check is done as soon as it is healthy', async () => {
    const w = world({ app: [[0, 'starting'], [30, 'healthy']] });
    expect(await w.run()).toEqual({ state: 'healthy', message: 'Running and healthy' });
    expect(w.seconds()).toBe(30);
    expect(w.said).toEqual(['Started. Waiting for its health check...']);
  });

  it('without a health check has to stay up for 20 seconds, and says so', async () => {
    const w = world({ app: [[0, 'up']] });
    expect(await w.run()).toMatchObject({ state: 'running', message: expect.stringContaining('no health check') });
    expect(w.seconds()).toBe(20);
    expect(w.said).toEqual(['Started. Making sure it stays up...']);
  });

  it('is only called healthy when every part has a health check', async () => {
    const w = world({ app: [[0, 'up']], db: [[0, 'healthy']] });
    expect(await w.run()).toMatchObject({ state: 'running' });
  });

  it('may restart while its database starts', async () => {
    const w = world({ app: [[0, 'up'], [2, 'restarting'], [3, 'up'], [5, 'restarting'], [7, 'up'], [9, 'restarting'], [14, 'up']], db: [[0, 'starting'], [14, 'healthy']] });
    expect(await w.run()).toMatchObject({ state: 'running' });
    expect(w.seconds()).toBeGreaterThanOrEqual(34);
    expect(w.said.at(-1)).toMatch(/app stopped and Docker restarted it \(3 times\)/);
  });

  it('gets its 20 seconds when it recovers just before time is up', async () => {
    const w = world({ app: [[0, 'up'], [4, 'restarting'], [112, 'up']] });
    expect(await w.run()).toMatchObject({ state: 'running' });
    expect(w.seconds()).toBe(132);
  });

  it('may have a helper that finishes', async () => {
    const w = world({ app: [[0, 'healthy']], migrate: [[0, 'up'], [6, 'exit 0']] });
    expect(await w.run()).toMatchObject({ state: 'healthy' });
    expect(w.seconds()).toBe(8);
  });

  it('that is not healthy yet after two minutes is still getting ready, not failed', async () => {
    const w = world({ app: [[0, 'starting']] });
    expect(await w.run()).toMatchObject({ state: 'starting', message: expect.stringContaining('still getting ready') });
    expect(w.seconds()).toBe(120);
  });

  it('may be unhealthy for a while first', async () => {
    const w = world({ app: [[0, 'unhealthy'], [60, 'healthy']] });
    expect(await w.run()).toMatchObject({ state: 'healthy' });
  });
});

describe('an app that does not run', () => {
  it('and keeps restarting fails, with its last lines since the deploy began', async () => {
    const script = [[0, 'up']];
    for (let s = 2; s < 200; s += 10) script.push([s, 'restarting'], [s + 8, 'up']);
    const w = world({ app: script }, { log: 'one\n\ncannot open /config\n' });
    const error = await failure(w);
    expect(error.message).toMatch(/^app keeps stopping\. Docker has restarted it \d+ times\. It is still listed under Deployed Apps/);
    expect(error.log).toEqual(['one', 'cannot open /config']);
    expect(w.logs).toHaveBeenCalledWith({ stdout: true, stderr: true, tail: 15, since: 990 });
  });

  it('and stops with an error fails at once', async () => {
    const w = world({ app: [[0, 'up'], [2, 'exit 78']] });
    expect((await failure(w)).message).toMatch(/^app started and then stopped with an error \(exit code 78\)/);
    expect(w.seconds()).toBe(4);
  });

  it('names the part that failed', async () => {
    const w = world({ app: [[0, 'healthy']], db: [[0, 'exit 1']] });
    expect((await failure(w)).message).toMatch(/^db started/);
  });

  it.each([
    ['stops by itself', [[0, 'up'], [2, 'exit 0']], {}, /^app started and then stopped by itself/],
    ['fails its own health check', [[0, 'starting'], [40, 'unhealthy']], {}, /^app is running, but its own health check fails/],
    ['never starts', [[0, 'created']], {}, /^app was created but did not start/],
    ['runs out of memory', [[0, 'exit 137']], { oom: true }, /^app ran out of memory/],
    ['is removed meanwhile', [[0, 'up'], [6, null]], {}, /^The container of app is gone/],
  ])('because it %s', async (_why, script, options, message) => {
    expect((await failure(world({ app: script }, options))).message).toMatch(message);
  });

  it('is not hidden by a healthy database when the app itself is removed', async () => {
    const w = world({ app: [[0, 'starting'], [6, null]], db: [[0, 'starting'], [10, 'healthy']] });
    expect((await failure(w)).message).toMatch(/^The container of app is gone/);
  });

  it('is not hidden by a healthy database when the app itself just stops', async () => {
    const w = world({ db: [[0, 'healthy']], app: [[0, 'up'], [4, 'exit 0']] });
    const error = await w.run(['db', 'app'], 'app').then(() => null, e => e);
    expect(error?.message).toMatch(/^app started and then stopped by itself/);
  });

  it('is still a failure when Docker refuses to hand over the log', async () => {
    const error = await failure(world({ app: [[0, 'exit 1']] }, { logsFail: true }));
    expect(error.log).toEqual([]);
  });

  it('does not show the app\'s own secrets in the log', async () => {
    const error = await failure(world({ app: [[0, 'exit 1']] }, { env: ['DB_PASS=correct-horse', 'TZ=Europe/Paris'], log: 'login correct-horse failed in Europe/Paris' }));
    expect(error.log).toEqual(['login *** failed in Europe/Paris']);
  });
});

describe('asking Docker', () => {
  it('looks only at this app\'s services in the shared project', async () => {
    const w = world({ app: [[0, 'healthy']], other_app: [[0, 'exit 1']] });
    expect(await w.run(['app'])).toMatchObject({ state: 'healthy' });
    expect(w.docker.listContainers).toHaveBeenCalledWith({ all: true, filters: { label: ['com.docker.compose.project=data'] } });
  });

  it('carries on after one question goes unanswered', async () => {
    const w = world({ app: [[0, 'healthy']] });
    w.dockerManager.executeWithRetry.mockRejectedValueOnce(new Error('timeout'));
    expect(await w.run()).toMatchObject({ state: 'healthy' });
  });

  it('never claims to know when Docker does not answer', async () => {
    const w = world({ app: [[0, 'healthy']] });
    w.dockerManager.executeWithRetry.mockRejectedValue(new Error('timeout'));
    expect(await w.run()).toMatchObject({ state: 'unknown' });
    expect(w.seconds()).toBe(120);
    expect(await checkDeploy({ dockerManager: null, project: 'data', services: ['app'] })).toMatchObject({ state: 'unknown' });
  });

  it('does not call an app failed because Docker went quiet', async () => {
    const w = world({ app: [[0, 'up']] });
    const ask = w.dockerManager.executeWithRetry.getMockImplementation();
    w.dockerManager.executeWithRetry.mockImplementation(async (operation) => { if (w.seconds() > 4) throw new Error('gone'); return ask(operation); });
    expect(await w.run()).toMatchObject({ state: 'unknown' });
  });
});

describe('logText', () => {
  const frame = (stream, text) => {
    const head = Buffer.alloc(8);
    head[0] = stream;
    head.writeUInt32BE(Buffer.byteLength(text), 4);
    return Buffer.concat([head, Buffer.from(text)]);
  };
  it('drops the header of every chunk, and keeps terminal output as it is', () => {
    expect(logText(Buffer.concat([frame(1, 'out\n'), frame(2, 'é err\n')]), false)).toBe('out\né err\n');
    expect(logText(Buffer.from('plain\n'), true)).toBe('plain\n');
    expect(logText('text')).toBe('text');
    expect(logText(undefined)).toBe('');
  });
});

describe('maskSecrets', () => {
  it.each([
    ['postgres://app:s3cret@db/app', 'postgres://app:***@db/app'],
    ['Authorization: Bearer abcdefgh.123', 'Authorization: Bearer ***'],
    ['{"api_key": "abcd1234"}', '{"api_key": "***"}'],
    ['MYSQL_PASSWORD=hunter2', 'MYSQL_PASSWORD=***'],
    ['Pulling image 12/40', 'Pulling image 12/40'],
  ])('%s', (text, masked) => expect(maskSecrets(text)).toBe(masked));

  it('hides only values with a secret\'s name, and not short ones', () => {
    expect(maskSecrets('abcdef ghijkl true', ['API_TOKEN=abcdef', 'NAME=ghijkl', 'USE_AUTH=true'])).toBe('*** ghijkl true');
  });
});
