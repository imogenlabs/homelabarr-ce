// Watches an app after Compose has started it, and says what became of it (HLCE-432).
// Compose is done as soon as the containers are started; an app that stops a second later
// looked like a success. Only list, inspect and logs are used, all of which the socket
// proxy allows, and the answer never depends on the logs being readable.

const WATCH_MS = 120_000; // how long an app gets to settle
const STEADY_MS = 20_000; // how long an app without a health check has to stay up
const POLL_MS = 2_000;
const LOG_LINES = 15;

const sleepFor = (ms) => new Promise(resolve => setTimeout(resolve, ms).unref?.());

/** A failed check. `log` is for the person who deployed; never log or store it. */
export class DeployCheckError extends Error {
  constructor(message, log = []) {
    super(message);
    this.name = 'DeployCheckError';
    this.log = log;
  }
}

/** Plain text from `docker logs`: without a TTY every chunk carries an 8-byte header. */
export function logText(buffer, tty) {
  if (!Buffer.isBuffer(buffer)) return String(buffer ?? '');
  if (tty) return buffer.toString('utf8');
  const parts = [];
  let at = 0;
  while (at + 8 <= buffer.length) {
    const end = at + 8 + buffer.readUInt32BE(at + 4);
    parts.push(buffer.subarray(at + 8, end));
    at = end;
  }
  return Buffer.concat(parts).toString('utf8');
}

const SECRET_NAME = /pass|secret|token|key|cred|auth/i;

/** Hide the container's own secrets, and anything that looks like one. */
export function maskSecrets(text, env = []) {
  let out = text;
  for (const entry of env) {
    const at = entry.indexOf('=');
    const value = entry.slice(at + 1);
    if (at > 0 && value.length >= 6 && SECRET_NAME.test(entry.slice(0, at))) out = out.replaceAll(value, '***');
  }
  return out
    .replace(/(:\/\/[^\s:/@]*:)[^\s@/]+@/g, '$1***@')
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 ***')
    .replace(/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;]{4,}/gi, '$1***');
}

// One container as it looks now. `seen` remembers when it last started, by our own clock.
function look(info, seen, now) {
  const { State: state = {}, RestartCount: restarts = 0 } = info;
  const before = seen.get(info.Id);
  const restarted = !!before && (before.restarts !== restarts || before.startedAt !== state.StartedAt);
  const memory = {
    startedAt: state.StartedAt,
    restarts,
    since: before && !restarted ? before.since : now,
    everRestarted: restarted || !!before?.everRestarted,
    stops: state.Status === 'exited' || state.Status === 'dead' ? (before?.stops ?? 0) + 1 : 0,
  };
  seen.set(info.Id, memory);
  const steady = now - memory.since;

  let status;
  if (state.Restarting || state.Status === 'restarting') status = 'restarting';
  else if (state.Status === 'running') status = { healthy: 'healthy', unhealthy: 'unhealthy', starting: 'starting' }[state.Health?.Status] ?? 'up';
  // Seen stopped twice in a row: Docker is not about to start it again.
  else if (memory.stops > 0) status = memory.stops < 2 ? 'stopping' : state.ExitCode === 0 ? 'finished' : 'stopped';
  else status = 'waiting';
  return { info, name: (info.Name || '').replace(/^\//, ''), status, steady, ...memory };
}

// Only what it wrote since this deploy: a container that was there before keeps its old log.
async function lastLines(dockerManager, { info }, since) {
  try {
    const raw = await dockerManager.executeWithRetry(
      docker => docker.getContainer(info.Id).logs({ stdout: true, stderr: true, tail: LOG_LINES, since }),
      'read the log of an app that did not start'
    );
    return maskSecrets(logText(raw, info.Config?.Tty), info.Config?.Env)
      .split('\n').map(line => line.trimEnd()).filter(Boolean).slice(-LOG_LINES);
  } catch {
    return []; // Older socket proxies refuse logs. The verdict stands without them.
  }
}

const times = (n) => (n === 1 ? 'once' : `${n} times`);
const KEPT = 'It is still listed under Deployed Apps, where you can read its log or remove it.';

function whyFailed({ name, status, info, restarts }) {
  if (info.State?.OOMKilled) return `${name} ran out of memory and was stopped. ${KEPT}`;
  if (status === 'unhealthy') return `${name} is running, but its own health check fails. ${KEPT}`;
  if (status === 'stopped') return `${name} started and then stopped with an error (exit code ${info.State?.ExitCode}). ${KEPT}`;
  if (status === 'finished') return `${name} started and then stopped by itself. ${KEPT}`;
  if (status === 'waiting') return `${name} was created but did not start. ${KEPT}`;
  return `${name} keeps stopping. Docker has restarted it ${times(restarts)}. ${KEPT}`;
}

function progressText(all) {
  const looping = all.find(c => c.everRestarted && c.status !== 'healthy');
  if (looping) return `${looping.name} stopped and Docker restarted it (${times(looping.restarts)}). Still watching...`;
  if (all.some(c => c.status === 'starting' || c.status === 'unhealthy')) return 'Started. Waiting for its health check...';
  return 'Started. Making sure it stays up...';
}

/**
 * Watch the containers of `services` in compose project `project`. `since` is when the
 * deploy began, in seconds. `main` is the service that is the app itself: a helper may
 * finish, the app may not.
 * Resolves to { state, message }, where state is 'healthy', 'running', 'starting' (still
 * getting ready when time was up) or 'unknown' (Docker could not be asked).
 * Throws DeployCheckError when the app does not run.
 */
export async function checkDeploy({ dockerManager, project, services, main, since = 0, onProgress = () => {} }, {
  watchMs = WATCH_MS, steadyMs = STEADY_MS, pollMs = POLL_MS, now = Date.now, sleep = sleepFor,
} = {}) {
  const unknown = { state: 'unknown', message: 'Started. HomelabARR could not ask Docker how it is doing, so open it to be sure.' };
  if (!dockerManager) return unknown;
  const wanted = new Set(services);
  const seen = new Map();
  let deadline = now() + watchMs;
  let extended = false;
  const missing = new Map(); // service -> how many answers in a row it was not in
  let said;

  for (;;) {
    let all = null;
    try {
      const infos = await dockerManager.executeWithRetry(async (docker) => {
        const list = await docker.listContainers({ all: true, filters: { label: [`com.docker.compose.project=${project}`] } });
        const mine = list.filter(c => wanted.has(c.Labels?.['com.docker.compose.service']));
        return Promise.all(mine.map(c => docker.getContainer(c.Id).inspect()));
      }, 'check the deployed app');
      all = infos.map(info => look(info, seen, now()));
      const here = new Set(infos.map(info => info.Config?.Labels?.['com.docker.compose.service']));
      for (const service of wanted) missing.set(service, here.has(service) ? 0 : (missing.get(service) ?? 0) + 1);
    } catch {
      // Docker was busy, or a container was replaced between the two questions. Ask again.
    }

    if (all) {
      const gone = [...missing].find(([, times]) => times >= 2)?.[0];
      if (gone) throw new DeployCheckError(`The container of ${gone} is gone. It was removed while HomelabARR was watching it.`);
      const fail = async (c) => { throw new DeployCheckError(whyFailed(c), await lastLines(dockerManager, c, since)); };

      const stopped = all.find(c => c.status === 'stopped');
      if (stopped) await fail(stopped);

      const ended = all.find(c => c.status === 'finished' && c.info.Config?.Labels?.['com.docker.compose.service'] === main);
      if (ended) await fail(ended);

      const alive = all.filter(c => c.status !== 'finished');
      if (all.length > 0 && alive.length === 0) await fail(all[0]);

      const settled = (c) => c.status === 'healthy' || (c.status === 'up' && c.steady >= steadyMs);
      if (alive.length > 0 && alive.every(settled) && ![...missing.values()].some(Boolean)) {
        return alive.every(c => c.status === 'healthy')
          ? { state: 'healthy', message: 'Running and healthy' }
          : { state: 'running', message: 'Running. This app has no health check of its own, so open it to be sure.' };
      }

      if (now() >= deadline) {
        const open = alive.filter(c => !settled(c));
        // Up again after restarts, just not for long enough yet: give it that time, once.
        if (!extended && open.every(c => c.status === 'up' || c.status === 'starting') && open.some(c => c.steady < steadyMs)) {
          extended = true;
          deadline = now() + steadyMs;
        } else {
          const bad = open.find(c => c.status !== 'starting' || (c.everRestarted && c.steady < steadyMs));
          if (bad) await fail(bad);
          return { state: 'starting', message: 'Started, and still getting ready. Some apps need a few minutes the first time.' };
        }
      }

      const text = progressText(all);
      if (text !== said) onProgress(said = text);
    } else if (now() >= deadline) {
      return unknown;
    }
    await sleep(pollMs);
  }
}
