# AGENTS.md: HomelabARR CE

HomelabARR Community Edition is a free, open-source (MIT) dashboard for self-hosted apps:
pick from thousands of Docker Compose templates and deploy one. React and Vite
frontend in `src/`, Node.js and Express backend with SQLite in `server/`, run as two
containers behind a socket proxy. Built by Imogen Labs. Nothing in this file is secret.

## Commands

CI (`.github/workflows/unit-tests.yml`) runs these, in this order, after `npm ci`:

```bash
npm run lint
npx tsc --project tsconfig.app.json --noEmit    # type-check
npm run test:coverage                           # vitest, server and web projects
```

`npm run build` type-checks and then runs `vite build`. End-to-end tests are Playwright
against `docker-compose.e2e.yml`; the steps are in `CONTRIBUTING.md`. Run the CI commands
before saying anything is done and paste the real output.

## Code rules

- Node 24 (`.nvmrc`; `engines` refuses 25). Tests live next to the code
  (`server/**/*.test.js`, `src/**/*.test.ts(x)`).
- Coverage thresholds in `vite.config.ts` only go up, in the same pull request that adds
  the tests. Never lower one to make a build pass.
- Never change a test to make code pass. A failing test means the code is wrong: fix the
  code. Never skip or delete a test.
- Never hardcode a port, a path or a credential. Never print an environment block.
- Never leave a floating version in a Dockerfile (`npm@latest`); `Dockerfile.backend`
  checks at build time that the native SQLite module loads. Keep that check.
- Never mount a Docker socket into the public demo. The socket proxy allows logs and keeps
  exec, archive, change and export denied.
- The apps come from the public catalog (`imogenlabs/eightly-templates`), pinned in
  `catalog.lock`. Never edit a catalog template here; fixes go to that repository.
  `apps/myapps/` belongs to users; leave it alone.
- Never write an app count, exact or rounded: the catalog changes daily. Say "thousands of apps".
  Do not touch the mobile app (`homelabarr-mobile`).
- Before adding an endpoint, an asset or a trust boundary, update the matching file in
  `docs/threat-model/`.

## Branches and pull requests

- Branch from `main` and open the pull request against `main`: `type/KEY-short-slug`,
  title `type: KEY imperative subject`. Dependency bumps come from Dependabot.
- Merging to `main` publishes the `:main` images only. People run `:latest`, and only a
  version tag (or the weekly rebuild of the newest release) moves that, so nothing merged,
  a catalog bump or a security fix included, reaches anyone until it is released. Prove
  anything that changes what leaves a user's machine on the `dev` branch first. Never
  delete `dev`.
- Never retag an image by hand; a retag drops the platform. Repair a bad release with a
  no-cache build and a new patch tag.
- Check a release by reading what is inside the image, not only that the tag exists.
- CI runs on GitHub-hosted runners only. Never set `runs-on: self-hosted` here.
- No `Co-Authored-By` lines. Keep tracker keys out of public text except branch names and
  pull request titles.

## Forbidden outright

- Any recursive force delete, in any spelling.
- `git stash`, or any git command that throws away uncommitted work.
- Pushing to `main` without the owner's yes.

## Read when

| When you are about to...                 | Read                              |
|------------------------------------------|-----------------------------------|
| Set up, test or send a change            | CONTRIBUTING.md                   |
| Run the end-to-end tests                 | tests/e2e/README.md               |
| Add an endpoint or change auth           | docs/threat-model/README.md       |
| Report or handle a security problem      | SECURITY.md, docs/INCIDENT-RESPONSE.md |
| Change what data is collected            | PRIVACY.md                        |
| Touch the demo                           | docs/demo-reset.md                |
| Work out how the parts connect           | docs/topology.md                  |
