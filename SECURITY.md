# Security Policy

For the full threat model, see [docs/threat-model/](docs/threat-model/README.md). For audit round history, see [docs/audit/](docs/audit/README.md).

## Supported Versions

Only the latest release is fully supported. The previous minor version receives security fixes only.

| Version | Supported |
|---------|-----------|
| Latest release | Yes — see [Releases](https://github.com/imogenlabs/homelabarr-ce/releases/latest) |
| Previous minor | Security fixes only |
| Older versions | No |

## Reporting a Vulnerability

**Do NOT open a public GitHub issue for security vulnerabilities.**

Instead, please report security issues privately:

- **Email:** michael@mjashley.com
- **Subject line:** `[SECURITY] HomelabARR CE — <brief description>`
- **Or on GitHub:** open a [Security Advisory](https://github.com/imogenlabs/homelabarr-ce/security/advisories/new)

### What to include

- Description of the vulnerability
- Steps to reproduce
- Affected version(s)
- Potential impact
- Suggested fix (if you have one)

### Response timeline

- **Acknowledgment:** Within 48 hours
- **Initial assessment:** Within 1 week
- **Fix (critical):** Within 72 hours of confirmation
- **Fix (high):** Within 2 weeks
- **Fix (medium/low):** Next release cycle

### What happens next

1. We confirm receipt and begin investigation
2. We work on a fix in a private branch
3. We release a patched version
4. We publicly disclose the vulnerability after the fix is available
5. We credit the reporter (unless they prefer anonymity)

## Security Architecture

### Authentication & Session Model

- **Access token:** HS256 JWT, 15-minute TTL, carried in `HttpOnly; Secure; SameSite=Strict` cookie `hl_session`, path `/`
- **Refresh token:** opaque 256-bit base64url string, SHA-256 hashed at rest in the encrypted database (`homelabarr.db`), 14-day TTL, carried in `HttpOnly; Secure; SameSite=Strict` cookie `hl_refresh`, path `/api/auth/refresh`
- **CSRF:** 256-bit token in non-HttpOnly `hl_csrf` cookie; echo via `X-CSRF-Token` header; `X-Requested-With: XMLHttpRequest` also required. Constant-time compare (`crypto.timingSafeEqual`)
- **Sessions** tracked by `jti` claim in the JWT. Revocation = setting `revoked_at` on the DB row. Users can list and revoke sessions through the API
- **MFA:** TOTP (`otpauth`, 30s window, ±1 step skew); 10 single-use backup codes (bcrypt-hashed at rest). Optional for every user, and turned on in [their settings](https://wiki.homelabarr.com/guides/web-dashboard/#two-factor-sign-in). Turning it on or off is recorded in the audit log. Someone who can run commands in the backend container can turn it off for a user (`server/disable-mfa.js`), so the owner of a server is never locked out
- **Password hashing:** bcrypt cost 12 via `bcryptjs` (pure-JS for portability). This is ~10x slower than native `bcrypt` but avoids native compilation requirements. The work factor of 12 meets OWASP 2025 ASVS L2 requirements.
- **Password storage:** transparent rehash-on-login for legacy hashes
- **Password reset:** 30-minute single-use 256-bit token, SHA-256 hashed at rest, all sessions revoked on success. The email needs a mail server (`SMTP_HOST` and related settings), which the shipped `homelabarr.yml` does not pass to the backend
- **Account lockout:** 15 failed logins lock that username for 30 minutes (HTTP 423); a `login.locked` alert goes to your alert webhook if you set `ALERT_WEBHOOK_URL` in `.env` (off by default). Separately, each client address is limited to 25 login attempts per 15 minutes.
- **API keys:** HMAC-SHA256 hashed before storage (never stored in plaintext); `hlr_` prefix; validated via `Authorization: Bearer hlr_...` header (mobile/CLI)
- `JWT_SECRET` is **required** (minimum 32 characters) — the server refuses to start without it
- **JWT key rotation:** dual-key support — after rotation, tokens signed with the previous key are accepted for up to 24 hours (not configurable). Keys are read fresh on each request; no restart needed after rotation.
- **API key HMAC isolation:** API key HMACs use a dedicated key (`API_KEY_HMAC_KEY`) or an HKDF-derived subkey from JWT_SECRET, so a JWT key compromise does not expose API key verifiers.
- User IDs generated with `crypto.randomBytes`, not `Math.random`

### Authorization

- Role hierarchy: `user` < `operator` < `admin`
- All sensitive endpoints require authentication (container logs, stats, ports, deployment, SSE streams)
- `/health` returns minimal `{status: "ok"}` to unauthenticated callers
- `AUTH_ENABLED=false` only works with loopback-only binding — the server refuses to disable auth while bound to a network interface

### Docker Access

The backend never touches the Docker socket. A [socket proxy](https://github.com/linuxserver/docker-socket-proxy) sidecar holds it and allows only what the dashboard needs: listing, creating, starting, stopping, restarting and removing containers, and reading logs. It refuses running commands inside containers and building images.

Being able to create containers is still powerful. Someone who signs in as an administrator can start a container that reaches the host, so sign-in is the boundary that matters. Use a strong password.

Also in place:
- Backend container runs as non-root user (`homelabarr:1001`), with no sudo
- All Linux capabilities dropped (`cap_drop: ALL`), and `no-new-privileges`
- Read-only root filesystem with explicit tmpfs mounts, and an AppArmor profile
- Backend port is not exposed to the host, only to the internal Docker network

### Network

- Backend binds to the internal Docker network only (no host port exposure)
- CORS is restricted to explicit origins (no wildcard in production)
- nginx serves the SPA with a full security header set: CSP, HSTS (2 years + preload), COOP, CORP, Permissions-Policy, X-Frame-Options DENY
- Error responses in production are stripped of internal details (file paths, stack traces, Docker status)

### Environment Variables

- Template variables passed to docker-compose are filtered through an explicit allowlist
- Compose commands are pinned to a fixed set (`up -d`, `down`, `logs`)
- `BACKEND_URL` is validated before nginx config injection (protocol + forbidden character checks)

## Security Best Practices for Users

### Required Configuration

The one-line install does steps 1 and 3 for you.

1. **Create the secrets** with `bash scripts/init-secrets.sh`. It makes the signing keys, the database key and a random first password
2. **Change the first admin password** after signing in
3. **Set `CORS_ORIGIN`** to the exact address you open

### Recommended Configuration

- Use Traefik with TLS for any internet-facing deployment
- Add Authelia for 2FA on public-facing instances
- Keep the Docker `proxy` network isolated from host networking
- Use firewall rules (UFW) to restrict access to management ports
- Review the changelog before upgrading

### Updates

- Watch this repository for new releases
- Update by running the [install command](https://wiki.homelabarr.com/guides/quick-start/) again. By hand, in `/opt/homelabarr`: `git pull && sudo docker compose -f homelabarr.yml pull && sudo docker compose -f homelabarr.yml up -d`
- Review the changelog before upgrading

## Scope

This policy covers the HomelabARR CE application code, Docker images, and official documentation. It does not cover:

- Third-party Docker images deployed through HomelabARR (report to the image maintainer)
- Your server's operating system or network configuration
- Cloudflare, Traefik, or Authelia vulnerabilities (report to their respective projects)

## Verifying Release Artifacts

All HomelabARR CE container images published to GHCR are:
- Built reproducibly by GitHub Actions (`.github/workflows/docker-build-push.yml`)
- Signed via Sigstore (cosign keyless, OIDC issuer `token.actions.githubusercontent.com`)
- Accompanied by SLSA build provenance and a BuildKit-attested SBOM
- Scanned with Trivy on the pushed digest; CRITICAL/HIGH findings block release

To verify before pulling:

```
cosign verify \
  --certificate-identity-regexp '^https://github.com/imogenlabs/homelabarr-ce/' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  ghcr.io/imogenlabs/homelabarr-backend:<tag>
```

Image tags have no `v`: release `v2.8.1` is the tag `2.8.1`. `latest` is the newest release, rebuilt every week for security updates.

To extract the SBOM:

```
docker buildx imagetools inspect \
  ghcr.io/imogenlabs/homelabarr-backend:<tag> \
  --format '{{ json .SBOM.SPDX }}' > backend.spdx.json
```

## Production Deployment Checklist

- `./secrets/` created by `scripts/init-secrets.sh`, readable only by you and the backend
- First admin password changed after the first sign-in
- `CORS_ORIGIN` pinned to the exact public origin (no wildcards)
- Docker socket proxy (`socket-proxy` service) present with `EXEC=0, BUILD=0`
- Socket proxy grants are the four the UI needs and no more: `ALLOW_START`, `ALLOW_STOP`, `ALLOW_RESTARTS`, `ALLOW_LOGS`. Leave `ALLOW_TOP`, `ALLOW_ARCHIVE`, `ALLOW_CHANGE` and `ALLOW_EXPORT` unset — the app never calls them
- `docker inspect homelabarr-backend` shows `ReadonlyRootfs: true` and `CapDrop: [ALL]`
- Images pinned to a tag AND sha256 digest in your compose file

## Incident Response

1. **Read recent security events** — `GET /api/audit?limit=500` (requires admin auth)
2. **Revoke all sessions** of a user — `POST /api/auth/sessions/revoke-all`, signed in as that user. It keeps the session you send it from
3. **Rotate the JWT key** — run `bash scripts/rotate-jwt-key.sh`. For an incident, also empty `./secrets/jwt_key_previous`, so tokens signed with the old key stop working at once
4. **Verify audit chain integrity** — `GET /api/audit` returns `chain.ok: true/false`. The audit log is a per-row hash chain anchored two ways: an in-DB `audit_chain_tip` (detects tail truncation) and an **out-of-band, HMAC-signed anchor file** (`<AUDIT_DIR>/chain-tip.anchor`, signed with `AUDIT_ANCHOR_KEY`, falling back to `JWT_SECRET`). A `chain.ok: false` carries a `kind`: `prev_hash_mismatch`/`row_hash_mismatch`/`id_gap`/`tail_truncated` (in-DB tampering), or `anchor_mismatch`/`anchor_unsigned`/`anchor_unreadable` (the signed anchor disagrees with the DB — evidence of a full-DB rewrite by a privileged attacker). The anchor secret is **not** stored in the DB, so a DB-only compromise cannot forge it; keep the anchor file on storage the DB process can write but treat its deletion as a tamper signal.
5. **Archive audit logs** — rotated JSONL files at `/app/server/activity-data/audit-*.jsonl.gz`

## Key Rotation Runbook

| Secret | Cadence | Script | Side effects |
|--------|---------|--------|--------------|
| JWT_KEY_CURRENT | 90 days | `scripts/rotate-jwt-key.sh` | None (previous key honored for up to 24 hours) |
| SQLCIPHER_KEY | 180 days | `scripts/rotate-sqlcipher-key.sh` | ~1s downtime during rekey |
| ALERT_WEBHOOK_SECRET | 365 days | Edit `./secrets/alert_webhook_secret`, restart backend | Downstream receiver must rotate simultaneously |
| DEFAULT_ADMIN_PASSWORD | One-shot | `scripts/init-secrets.sh` (first boot only) | N/A |

## Secrets Management

`readSecret()` resolves in this order:
1. `/run/secrets/<lowercased name>` (Docker Compose `secrets:` file mount -- default)
2. `$<NAME>_FILE` environment variable pointing to a file path
3. `$<NAME>` direct environment variable (legacy, discouraged)

### Using with Vault / SOPS / 1Password

Any tool that materializes secrets to disk works with the `_FILE` indirection:
- **Vault Agent:** template that writes to `/run/secrets/jwt_key_current`, restart backend on lease refresh
- **SOPS:** `sops -d secrets.enc.yaml | yq -o=json | jq -r '.jwt_secret' > ./secrets/jwt_key_current`
- **1Password Connect:** `op inject -i secrets.tmpl -o ./secrets/jwt_key_current`

## Backup & Recovery

Use the wiki's [backup](https://wiki.homelabarr.com/guides/faq/#how-do-i-back-up-everything). It holds everything a new server needs: accounts, keys, settings and your apps' data. It contains your secrets, so keep it private, and keep a copy off the server.

`scripts/backup.sh` copies only the database (sessions and the audit log) and the secrets folder. Accounts, API keys and app data are not in it, so it is not enough to restore a server.

**WARNING:** Losing both the data volumes AND the secrets = unrecoverable data loss. This is the cost of at-rest encryption.

## Safe Harbor

We will not pursue legal action against good-faith security research that limits testing to demo.homelabarr.com or your own self-hosted instance, avoids data destruction, and reports promptly.

## Deployment Topologies

### Topology A — Single Host (default)
Traefik, frontend, backend, and socket-proxy all on the same Docker host. The `homelabarr-internal` bridge network is the trust boundary. No mTLS required.

### Topology B — Split Host (edge VPS + home lab via WireGuard)
1. Traefik on the edge VPS terminates TLS
2. Backend on the home lab, reachable only via WireGuard peer IP
3. Host firewall: `ufw allow from <wg-peer-ip> to any port 8092 proto tcp`
4. For additional security, enable mTLS between Traefik and backend

## Disaster Recovery

[Restore the wiki's backup onto a new server](https://wiki.homelabarr.com/guides/faq/#how-do-i-restore-a-backup). Those steps are run on fresh machines whenever they change.

To check the image before you start it, use the command under [Verifying Release Artifacts](#verifying-release-artifacts).

### What does NOT come back
- Anything created after the backup was made

## Acknowledgments

We appreciate responsible disclosure and will credit security researchers who report valid vulnerabilities.

## Disclosure Policy

90-day coordinated disclosure window from acknowledgment. Earlier if patch ships sooner. Coordinated disclosure preferred. See [docs/ir/playbooks/PB-08-disclosed-vuln.md](docs/ir/playbooks/PB-08-disclosed-vuln.md).

## Machine-readable disclosure contact

A copy of this disclosure policy is available at:
- https://demo.homelabarr.com/.well-known/security.txt (RFC 9116)

## Active Incident Response

For active exploitation, see [docs/ir/00-first-60-seconds.md](docs/ir/00-first-60-seconds.md).
