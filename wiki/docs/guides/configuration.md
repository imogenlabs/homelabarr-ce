# Configuration

HomelabARR reads its settings from `/opt/homelabarr/.env`. The installer creates that file. After changing it, apply the change:

```bash
cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d
```

---

## Required Setup

The [one-line install](quick-start.md) does both of these for you. If you install by hand, HomelabARR won't start without them:

| What | Why | How |
|------|-----|-----|
| `./secrets/` files | The JWT signing keys, the initial admin password, and the database key are read from files, not environment variables | `bash scripts/init-secrets.sh` (run once, from `/opt/homelabarr`) |
| `CORS_ORIGIN` | The exact address you open the dashboard at, e.g. `http://192.0.2.100:8084` or `https://homelabarr.example.com` | A line in `.env`: `CORS_ORIGIN=http://YOUR-SERVER-IP:8084` |

You don't need `JWT_SECRET` or `DOCKER_GID` with the shipped `homelabarr.yml`. The JWT key comes from `./secrets/jwt_key_current`, and the backend reaches Docker through the bundled socket proxy.

---

## Server Settings

Optional, but useful:

| Variable | Default | What it does |
|----------|---------|-------------|
| `ALLOW_PLAIN_HTTP` | `false` | Set to `true` only if you open the dashboard at a plain `http://` address with no HTTPS proxy in front. It drops the `Secure` flag from login cookies (otherwise the browser discards them and you can't stay logged in), and turns off HSTS and the CSP `upgrade-insecure-requests` directive. Use it on a trusted LAN only. |
| `FRONTEND_PORT` | `8084` | Port for the web dashboard |
| `HOMELABARR_VERSION` | `latest` | The version to run, such as `2.9.0`. `latest` is the newest release. See [going back to an earlier version](faq.md#how-do-i-go-back-to-an-earlier-version). |
| `ANALYTICS` | `on` | Frontend only. Anonymous usage data (install count, version, page views, masked clicks, deploys) goes to the project through your dashboard's own address. Set to `off` to send nothing. What is sent is listed in [PRIVACY.md](https://github.com/imogenlabs/homelabarr-ce/blob/main/PRIVACY.md). An admin can also turn it off under **Settings → Usage Data**. |

!!! info "The sign-in screen stays on"
    HomelabARR controls Docker on your server, so it does not start with sign-in turned off unless it listens only to the machine itself. The standard install listens on your network, so `AUTH_ENABLED=false` stops it from starting.

---

## App Settings

Every app you deploy gets these:

| Setting | Value | What it does |
|----------|---------|-------------|
| `TZ` | The `TZ` line in `/opt/homelabarr/.env`, or `UTC` | The app's timezone, such as `America/New_York` |
| `APPFOLDER` | `/opt/appdata` | Where deployed apps store their data |
| `POOL_ROOT` | `/mnt` | Shared storage root for media and downloads |
| `ID` | `1000` | The user and group the app runs as |
| `DOMAIN` | What you type in the Deploy dialog | Your domain name (only used in Traefik mode) |

Changed `TZ`? Deploy an app again to give it the new timezone. The installer sets it to your server's own timezone.

Media apps save under `/mnt/data`. The installer creates it. If you install by hand, create it yourself, or apps that run as user 1000 cannot save there:

```bash
sudo install -d -o 1000 -g 1000 /mnt/data
```

---

## Example .env File

```
# The address you open the dashboard at
CORS_ORIGIN=http://192.0.2.100:8084
FRONTEND_PORT=8084

# The timezone your apps use
TZ=America/New_York

# Only for a plain http:// address with no HTTPS proxy in front
ALLOW_PLAIN_HTTP=true
```

Git already ignores `.env` and `secrets/`, so updating HomelabARR never touches or shares them.

---

## Where Does My Data Go?

**App data** goes in `/opt/appdata/` (or wherever `APPFOLDER` points):

```
/opt/appdata/
├── plex/           # Plex libraries and settings
├── radarr/         # Radarr config and database
├── sonarr/         # Sonarr config and database
├── qbittorrent/    # Download client settings
└── ...
```

Each app gets its own folder. **This is what you back up.**

**HomelabARR's own data** lives in three Docker volumes:

- `homelabarr-config`: user accounts, API keys, and sessions
- `homelabarr-data`: app data and logs
- `homelabarr-activity`: the activity log

They persist across restarts and updates. To back everything up, see the [FAQ](faq.md#how-do-i-back-up-everything).

---

## Credential Security

Your passwords are never stored in plain text.

- **Passwords** are hashed with **bcrypt (12 rounds)** before writing to disk. The stored value looks like `$2a$12$xK9...` — not reversible.
- **Sign-in sessions** are signed with the key in `secrets/jwt_key_current`. The dashboard renews them while you use it.
- **API keys** are generated with `crypto.randomBytes(32)` — 256 bits of cryptographic randomness, prefixed with `hlr_`.
- **Sessions** use random IDs via `crypto.randomBytes(12)` and are invalidated on logout.

All auth data is stored in `/app/server/config/` inside the backend container, persisted by the `homelabarr-config` volume.

!!! warning "Keep the secrets folder"
    `/opt/homelabarr/secrets/` holds the keys that protect your accounts. Back it up with your data, and never share it.

---

## Docker Access

HomelabARR never touches the Docker socket itself. A small proxy container, `homelabarr-socket-proxy`, sits in between and allows only the Docker calls the dashboard needs. See [Security](security.md).

---

## Network Setup

**Standard mode:** containers use Docker's bridge network. Each app gets a port and you access it directly.

**Traefik mode:** containers join a network called `proxy` so Traefik can route traffic to them. Create it once:

```bash
docker network create proxy
```

See the [Traefik & Domain Setup](traefik-setup.md) guide for the full walkthrough.
