# STRIDE Per Element

## Browser (USER)

| Threat | Description | Likelihood | Impact | Controls | Residual |
|--------|-------------|-----------|--------|----------|----------|
| **S**poofing | Attacker impersonates user via stolen cookie | Medium | High | R2.5 HttpOnly+Secure+SameSite=Strict, R3 short-lived JWT (15min) | Low |
| **T**ampering | XSS modifies DOM to exfiltrate data | Low | High | R2 CSP (no unsafe-inline), R2 no dangerouslySetInnerHTML | Low |
| **R**epudiation | User denies action | Low | Medium | R6 audit log with IP + user agent | Low |
| **I**nfo Disclosure | Session cookie leaked via XSS | Low | Critical | R2.5 HttpOnly cookie (JS can't read) | Low |
| **D**enial of Service | Client-side resource exhaustion | Low | Low | R1 rate limiting | Low |
| **E**levation | CSRF to invoke admin action | Low | High | R2.5 CSRF double-submit + X-Requested-With | Low |

## nginx (Frontend)

| Threat | Description | Likelihood | Impact | Controls | Residual |
|--------|-------------|-----------|--------|----------|----------|
| **S**poofing | Fake origin header | Low | Low | R9 Referrer-Policy + CORS | Low |
| **T**ampering | Response injection | Low | High | R2 CSP, R9 COOP/CORP | Low |
| **I**nfo Disclosure | Server header leaks version | Low | Low | R9 Server header stripped | Low |
| **D**enial of Service | Request flood | Medium | Medium | R1 rate limiting, CF L7 | Medium |

## Backend

| Threat | Description | Likelihood | Impact | Controls | Residual |
|--------|-------------|-----------|--------|----------|----------|
| **S**poofing | Forged JWT / alg:none | Low | Critical | R3 strict HS256, R7 key rotation | Low |
| **S**poofing | Second factor removed to get in with a stolen password | Low | High | `/auth/mfa/disable` needs a session or the user's API key, plus the password, and is audited; `server/disable-mfa.js` has no web route, needs command access to the container (which already means control of the host), and is audited at the user's next sign-in | Low |
| **I**nfo Disclosure | `GET /auth/mfa` tells an attacker who has a second factor | Low | Low | Session or API key required, answers only for that user, returns on/off and a count, never the secret or the codes | Low |
| **T**ampering | Audit log modification | Low | High | R6 hash chain, R12 validator | Low |
| **R**epudiation | Admin denies container action | Low | Medium | R6 audit + R10 attackTag | Low |
| **I**nfo Disclosure | /api/health leaks internals | Resolved | Medium | R9.6 route gating (401) | Low |
| **D**enial of Service | Brute force login | Medium | Medium | R1 rate limit, R6 persistent store, R6 account lockout | Low |
| **E**levation | Container escape to host | Low | Critical | R4 cap-drop ALL, AppArmor, read-only rootfs, no docker.sock | Low |
| **T**ampering | A changed catalog release ships a hostile template | Low | High | Release pinned by commit SHA and archive sha256 in `catalog.lock`; app count checked at build; bumps arrive by reviewed pull request | Low |
| **I**nfo Disclosure / **T**ampering | `GET /applications/:appId/icon` (public, like the app list) used to read other files or run script | Low | Medium | The id is looked up in the loaded catalog, never joined into a path; unknown ids get 404; icons are sent with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` and `nosniff`, so an SVG stays inert when opened directly | Low |

## Socket Proxy

| Threat | Description | Likelihood | Impact | Controls | Residual |
|--------|-------------|-----------|--------|----------|----------|
| **S**poofing | Bypass proxy to direct socket | Low | Critical | R4 no docker.sock mount in backend | Low |
| **T**ampering | Modify proxy config | Low | High | R4 read-only rootfs on proxy | Low |
| **E**levation | EXEC/BUILD via proxy | Low | Critical | R4 EXEC=0, BUILD=0 allowlist | Low |

## Data Volumes (DB + Audit)

| Threat | Description | Likelihood | Impact | Controls | Residual |
|--------|-------------|-----------|--------|----------|----------|
| **T**ampering | Modify DB records | Low | High | R7 SQLCipher encryption | Low |
| **I**nfo Disclosure | Backup theft reveals data | Medium | High | R7 SQLCipher + R8 GPG on backups | Low |
| **D**enial of Service | Disk exhaustion | Medium | Medium | R4 tmpfs limits, R6 log rotation | Medium |

## Package (`.deb` and `.rpm`)

| Threat | Description | Likelihood | Impact | Controls | Residual |
|--------|-------------|-----------|--------|----------|----------|
| **T**ampering | A changed package runs as root on the user's machine | Low | Critical | Built in CI from the tagged source. Not distributed until the signed repository exists | Medium until then |
| **T**ampering | `restore` is given a file that is not a copy of the data | Medium | High | The three folders have to be in it, and nothing else, before anything is deleted | Low |
| **I**nfo Disclosure | The first password ends up in a log | Low | High | `status` names the file, the service never prints it. Copies of the data are readable by root only | Low |
| **D**enial of Service | An update does not start, or the power goes in the middle | Medium | High | What ran before is written down first, and runs again with its data | Low |
| **E**levation | A local user changes what runs as root | Low | Critical | `/etc/homelabarr.conf` and `/usr/share/homelabarr` are writable by root only. An adopted folder keeps its owner, who could already control that install | Low |
