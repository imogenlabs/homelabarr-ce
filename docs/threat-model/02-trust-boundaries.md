# Trust Boundaries

1. **Internet → Cloudflare edge** — TLS termination, DDoS mitigation, bot fight mode. Protocol: HTTPS. Auth: none (public). Controls: R2 CSP headers set at CF edge, R8 HSTS preload.

2. **Cloudflare → nginx (frontend container)** — HTTPS or HTTP (depends on tunnel config). Auth: CF edge cert. Controls: R2 CSP, R4 container hardening (read-only rootfs, cap-drop ALL).

3. **nginx → backend container** — HTTP over Docker bridge network. Auth: none (network isolation is the boundary). Controls: R4 internal network (`homelabarr-internal`), R9.6 route gating.

4. **Backend → socket-proxy → Docker daemon** — HTTP/TCP over internal Docker network. Auth: none (endpoint allowlist on proxy). Controls: R4 socket proxy with EXEC=0/BUILD=0 and a per-operation allowlist (`ALLOW_START`/`ALLOW_STOP`/`ALLOW_RESTARTS`/`ALLOW_LOGS` only), R4 cap-drop ALL on backend.

5. **Backend → data volume (SQLCipher DB)** — Filesystem read/write. Auth: SQLCipher key from Docker secrets. Controls: R7 encryption at rest, R6 hash-chained audit log.

6. **Backend → activity-data volume (audit JSONL)** — Append-only filesystem writes. Auth: none (filesystem permissions). Controls: R6 hash chain, R12 chaos validation.

7. **Browser → SPA** — HTTPS + cookies. Auth: hl_session HttpOnly cookie + hl_csrf double-submit. Controls: R2 CSP, R2.5 cookie-based auth, R3 CSRF.

8. **CI runner → GHCR** — HTTPS + OIDC token. Auth: GitHub OIDC. Controls: R5 cosign signing, R5 SHA-pinned actions, R11 evidence collection.

9. **Host → backup destination** — Protocol TBD (rclone/rsync/S3). Auth: rclone config or AWS credentials. Controls: R8 GPG encryption, R8 sha256 manifest signing.

10. **Browser → analytics (PostHog, through nginx)** — From v2.6.8, on unless `ANALYTICS=off`. The browser posts page views, masked clicks and four named events to its own origin at `/ingest/`; nginx forwards them to PostHog US cloud with cookies and `X-Forwarded-For` stripped. The library is bundled, so `script-src 'self'` and `connect-src 'self'` are unchanged. Events carry a random install id from the backend (`/health`), never a hostname, URL, referrer, username or container name (`src/lib/analytics.ts` removes them before send). The project key is public by design. nginx resolves PostHog per request, so a host without DNS still starts. Controls: PRIVACY.md documents the flow; `server/regression/analytics-opt-in.regression.test.js` and `quickstart.yml` lock it.

11. **Public app catalog → backend image (build time)** — HTTPS download from codeload.github.com during the image build, never at runtime on a user's machine. Auth: none (public repository). The release is pinned by full commit SHA in `catalog.lock`, and the archive must match the lock's sha256 before it is unpacked; the build fails if the app count differs from the catalog's own `catalog-stats.json` (`scripts/fetch-catalog.mjs`). Changes arrive only through the weekly bump pull request (`catalog-bump.yml`), which links the catalog's diff for review. The templates are third-party content: they are deployed as written, so an app that asks for privileged mode, the Docker socket or host networking gets it when the user deploys it. Controls: pin + checksum, review of the bump pull request, the socket proxy (R4) for the backend's own Docker access, and the catalog's own pull-request checks upstream.

12. **Deploy dialog → compose file of the deployed app** — A signed-in user's values reach Compose only as environment variables, and only under names the app's own template uses. A name qualifies when the template uses it in `environment`, `command`, `dns` or inline `configs` content, all of which stay inside the app's own container. A name also used in `image`, `volumes`, `ports`, `security_opt`, `labels` or any other key is never settable, so a value cannot choose an image, mount a host path or change a security option. Controls: the name allowlist (`settableVariables`), a character gate (no newline, backtick or `$` anywhere; no spaces, quotes or backslashes in a value used in a start command; no quotes or backslashes in one used in an inline config), a 256-character limit, authentication on `/deploy`. The server address asked for DNS apps is the one value that reaches `ports`: it must be a plain IPv4 address and only chooses where port 53 is opened. Residual: a value can still pass an unexpected single argument to the app's own program, and any signed-in user can deploy.

13. **Visitor → public demo (`POST /auth/demo`)** — Only when the server runs with `DEMO_MODE=true`, which no install does by default, this route signs a visitor in to the demo's public account without a password. With demo mode off it answers 404 and starts no session. It grants nothing the published `admin` / `admin` login did not. Controls: the check is on the server, per request (`isDemoMode`); `demoGuard` still refuses every account change; the login rate limit applies; the demo has no Docker socket and resets every 30 minutes; `server/routes/demo-mode.routes.test.js` locks both states. Residual: setting `DEMO_MODE=true` on a real server would let anyone who can reach it sign in as an administrator, so it must never be set there.
