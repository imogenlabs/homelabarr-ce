# Security

HomelabARR CE ships with a production-grade security envelope by default. This page summarizes the controls that are active on every deployment. For the full disclosure policy, see [SECURITY.md](https://github.com/imogenlabs/homelabarr-ce/blob/main/SECURITY.md).

---

## What ships by default

- **Authentication:** JWT access tokens (15-min TTL) + refresh tokens (14-day TTL), both in HttpOnly/Secure/SameSite=Strict cookies. No localStorage tokens.
- **Two-factor sign-in:** optional, with an authenticator app (TOTP) and 10 single-use backup codes. You turn it on [through the API](api-reference.md#turn-on-two-factor-sign-in); the dashboard has no button for it yet.
- **Password hashing:** bcrypt cost 12 with automatic rehash on login.
- **Rate limiting:** 25 failed sign-ins per 15 minutes from one address. 15 failed sign-ins lock that username for 30 minutes.
- **CSRF protection:** double-submit cookie pattern with constant-time compare.
- **API keys:** HMAC-SHA256 hashed before storage. `hlr_` prefix. Never stored in plaintext.
- **Audit log:** hash-chained tamper-evident log with daily rotation. Every auth event, container action, and admin operation is recorded.
- **Docker socket proxy:** backend never touches the Docker socket directly. A linuxserver socket-proxy sidecar with an endpoint allowlist mediates all Docker API access. `EXEC=0` and `BUILD=0` deny arbitrary command execution and image builds; `ALLOW_START`, `ALLOW_STOP`, `ALLOW_RESTARTS` and `ALLOW_LOGS` grant exactly the four container operations the dashboard offers. `ALLOW_LOGS` is read-only and covers only `GET /containers/{id}/logs` — without it the View Logs dialog opens empty.
- **Container hardening:** `cap_drop: ALL`, `read_only: true`, `no-new-privileges`, memory/PID limits, AppArmor profile.
- **Encryption at rest:** SQLCipher AES-256 on all databases. Key rotation scripts included.

## Security headers

Every response from the nginx frontend includes:

| Header | Value |
|--------|-------|
| Content-Security-Policy | `default-src 'self'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests` |
| Strict-Transport-Security | `max-age=63072000; includeSubDomains; preload` |
| X-Frame-Options | `DENY` |
| X-Content-Type-Options | `nosniff` |
| Referrer-Policy | `strict-origin-when-cross-origin` |
| Permissions-Policy | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| Cross-Origin-Opener-Policy | `same-origin` |
| Cross-Origin-Resource-Policy | `same-site` |

## Vulnerability disclosure

Report security issues privately:

- **Email:** michael@mjashley.com
- **GitHub:** [Security Advisories](https://github.com/imogenlabs/homelabarr-ce/security/advisories/new)
- **Machine-readable:** [/.well-known/security.txt](https://demo.homelabarr.com/.well-known/security.txt) (RFC 9116)

We answer within 48 hours, and fix critical problems within 72 hours of confirming them.

## For operators

- **Threat model:** [docs/threat-model/](https://github.com/imogenlabs/homelabarr-ce/tree/main/docs/threat-model) — asset inventory, trust boundaries, STRIDE analysis, attack trees, residual risk register.
- **Incident response:** [docs/ir/](https://github.com/imogenlabs/homelabarr-ce/tree/main/docs/ir) — 11 playbooks covering credential compromise, cosign failures, dependency SLA breaches, and more.
- **Compliance posture:** [compliance/](https://github.com/imogenlabs/homelabarr-ce/tree/main/compliance) — CIS Docker v1.6.0, NIST CSF 2.0, OWASP ASVS v4.0.3 L2 alignment.
- **Audit trail:** [docs/audit/](https://github.com/imogenlabs/homelabarr-ce/tree/main/docs/audit) — 18 rounds, 201+ findings shipped.
- **Dependency policy:** [docs/governance/dependency-update-policy.md](https://github.com/imogenlabs/homelabarr-ce/blob/main/docs/governance/dependency-update-policy.md) — SLA-governed update classes with automated staleness enforcement.
