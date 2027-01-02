<p align="center">
  <a href="https://github.com/imogenlabs/homelabarr-ce">
    <img src="wiki/docs/img/mascot-600.webp" alt="HomelabARR" width="120">
  </a>
</p>

<h1 align="center">HomelabARR</h1>

<p align="center"><strong>Your homelab, one App Store. Pick an app, click Deploy, and it is running.</strong></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="wiki/docs/img/hero-dark.webp">
    <img src="wiki/docs/img/hero-light.webp" alt="Browsing popular apps and Movies & TV in HomelabARR, then searching for Jellyfin and opening its deploy dialog" width="880">
  </picture>
</p>

HomelabARR is a dashboard for self-hosted apps. No hunting for Compose files, no editing YAML, no guessing at ports. Plex, Jellyfin, Sonarr, Radarr, qBittorrent, Ollama, Home Assistant, Immich and thousands more are ready to go.

It is free and open source under the MIT license. There is no account to make. It sends anonymous usage data by default, and an admin can turn that off in Settings ([Privacy](PRIVACY.md)).

[![Release](https://img.shields.io/github/v/release/imogenlabs/homelabarr-ce?style=flat-square&label=release&color=18181b)](https://github.com/imogenlabs/homelabarr-ce/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-18181b?style=flat-square)](LICENSE)
[![Discord](https://img.shields.io/discord/1334411584927301682?style=flat-square&label=discord&color=18181b)](https://discord.gg/Pc7mXX786x)

**[Live demo](https://demo.homelabarr.com)** · **[Compare](https://homelabarr.com/compare)** · **[Docs](https://wiki.homelabarr.com)** · **[Install](https://wiki.homelabarr.com/guides/quick-start/)** · **[Releases](https://github.com/imogenlabs/homelabarr-ce/releases)** · **[Security](SECURITY.md)** · **[Eight.ly](https://eight.ly)**

The demo signs you in by itself and resets every 30 minutes. Choosing between systems? See how HomelabARR [compares with CasaOS, Umbrel and Unraid](https://homelabarr.com/compare).

## How it fits together

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#f4f4f5', 'primaryBorderColor': '#a1a1aa', 'primaryTextColor': '#18181b', 'lineColor': '#71717a', 'secondaryColor': '#fafafa', 'tertiaryColor': '#fafafa', 'clusterBkg': '#fafafa', 'clusterBorder': '#d4d4d8', 'actorBkg': '#f4f4f5', 'actorBorder': '#a1a1aa', 'actorTextColor': '#18181b', 'actorLineColor': '#a1a1aa', 'signalColor': '#52525b', 'signalTextColor': '#18181b'}}}%%
flowchart LR
  U["Your browser"]
  subgraph host["Your server"]
    F["Frontend<br/>nginx, port 8084"]
    B["Backend<br/>sign-in and deploys"]
    T[("App catalog<br/>Compose files")]
    P["Socket proxy<br/>list, start, stop, logs"]
    D["Docker"]
    A["Your apps<br/>Plex, Sonarr, ..."]
  end
  U -- "HTTP or HTTPS" --> F
  C["Public app catalog<br/>imogenlabs/eightly-templates"] -. "built into the image" .-> T
  F --> B
  B -- "reads" --> T
  B --> P
  P --> D
  D --> A
```

## Quick start

On a Linux server (Ubuntu, Debian or Fedora), run:

```bash
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
```

It installs Docker if you don't have it, starts HomelabARR, and prints the address to open and your first password. It asks nothing. [Read the script](install-remote.sh) first if you like. To update later, run the same command again.

### Install by hand

The same steps, one at a time, on Ubuntu or Debian:

```bash
# 1. Install Docker and the two tools the setup needs
curl -fsSL https://get.docker.com | sudo sh
sudo apt-get install -y git acl

# 2. Download HomelabARR
sudo git clone https://github.com/imogenlabs/homelabarr-ce.git /opt/homelabarr
sudo chown -R "$USER": /opt/homelabarr
cd /opt/homelabarr

# 3. Create the secrets (the first admin password is printed)
bash scripts/init-secrets.sh

# 4. Create the shared media folder that Sonarr, Radarr and similar apps save to
sudo install -d -o 1000 -g 1000 /mnt/data

# 5. Save the address you will open. Plain http:// also needs ALLOW_PLAIN_HTTP
echo "CORS_ORIGIN=http://$(hostname -I | awk '{print $1}'):8084" > .env
echo "ALLOW_PLAIN_HTTP=true" >> .env

# 6. Install the AppArmor profiles (does nothing without AppArmor), then start
sudo bash scripts/install-apparmor.sh
sudo docker compose -f homelabarr.yml up -d
```

Open `http://your-server-ip:8084`. Log in as `admin` with the password printed by `scripts/init-secrets.sh` (also saved in `./secrets/default_admin_password`), then change it.

- **HTTPS:** behind Traefik, Caddy or another HTTPS proxy, set `CORS_ORIGIN` in `.env` to your `https://` address and remove the `ALLOW_PLAIN_HTTP` line. Only use `ALLOW_PLAIN_HTTP=true` on a network you trust.
- **After changing `.env`:** run `sudo docker compose -f homelabarr.yml up -d` again.

More options and building from source: [install guide](https://wiki.homelabarr.com/guides/quick-start/).

## What you get

- **Thousands of apps, one click each:** pick a category tab, such as Media, Movies & TV, Downloaders, AI or Home Automation, and its apps show below by subcategory. Search finds any of them.
- **Your choice of exposure:** plain IP and port, Traefik with SSL, or Traefik with Authelia for two-factor login.
- **Container management:** start, stop, restart, remove and read logs.
- **Port Manager:** every port in use across your stack.
- **Your own apps:** drop a Compose YAML file in `apps/myapps/` and it shows up under My Apps.
- **Mobile app:** manage your homelab from your phone.

## What this repo adds

The apps come from the public [Eight.ly app catalog](https://github.com/imogenlabs/eightly-templates): one folder per app, with a plain Compose file, a short listing and an icon. Read any of them, or use one on your own Docker host. The apps are the work of their authors; the images come from each project's own registry. HomelabARR does not rebuild them.

Each image is built with the catalog release pinned in `catalog.lock`, and a weekly pull request moves that pin to the newest release. Something wrong with an app? Every deploy dialog has a **Suggest a fix** link to that app's folder. A fix merged there reaches HomelabARR and [Eight.ly OS](https://eight.ly) alike.

What it adds around those files:

- **One click, three ways to expose an app.** The backend rewrites the Compose file for the mode you pick, fills in your timezone, user and data paths, and streams the output back as it runs.
- **Docker access that is not the raw socket.** The backend talks to Docker through a proxy that lists, starts, stops and reads logs, and refuses exec and image builds.
- **Sign-in built for a server on your network.** Optional two-factor, rate limiting, account lockout and an audit log, with images signed on every build.

## How it works

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#f4f4f5', 'primaryBorderColor': '#a1a1aa', 'primaryTextColor': '#18181b', 'lineColor': '#71717a', 'secondaryColor': '#fafafa', 'tertiaryColor': '#fafafa', 'clusterBkg': '#fafafa', 'clusterBorder': '#d4d4d8', 'actorBkg': '#f4f4f5', 'actorBorder': '#a1a1aa', 'actorTextColor': '#18181b', 'actorLineColor': '#a1a1aa', 'signalColor': '#52525b', 'signalTextColor': '#18181b'}}}%%
sequenceDiagram
  autonumber
  participant B as Browser
  participant F as Frontend
  participant A as Backend
  participant D as Docker
  B->>F: Click Deploy (app and mode)
  F->>A: Deploy request
  A->>A: Load the Compose file for the app
  A->>A: Adjust it for the mode, fill in your settings
  A->>D: docker compose up -d, through the socket proxy
  D-->>A: Output as the image pulls and starts
  A-->>F: Live progress
  A->>D: Does it stay up?
  D-->>A: Healthy, running or restarting
  F-->>B: Deploy dialog shows the log, then how the app is doing
```

Three containers:

| Service | Role |
|---------|------|
| **Frontend** | The dashboard, served by nginx on port 8084. |
| **Backend** | Reads the app catalog, deploys apps and handles sign-in. |
| **Socket proxy** | The only thing that touches Docker. It allows listing, starting, stopping and log reads, and refuses exec and image builds. |

Details: [architecture](https://wiki.homelabarr.com/guides/architecture/).

## Security

- Rate limiting, account lockout and [optional two-factor sign-in](https://wiki.homelabarr.com/guides/web-dashboard/#two-factor-sign-in).
- An encrypted database, and a tamper-evident audit log.
- Hardened containers: read-only, no extra privileges, AppArmor profiles.
- Signed images with an SBOM, scanned for vulnerabilities on every build.

Verify an image before you run it:

```bash
cosign verify \
  --certificate-identity-regexp '^https://github.com/imogenlabs/homelabarr-ce/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  ghcr.io/imogenlabs/homelabarr-backend:latest
```

Found a vulnerability? See [SECURITY.md](SECURITY.md). The [threat model](docs/threat-model/README.md) and [audit history](docs/audit/README.md) are in `docs/`.

## Settings

| Setting | Default | What it does |
|---------|---------|--------------|
| `CORS_ORIGIN` | required | The address you open the dashboard at. |
| `ALLOW_PLAIN_HTTP` | `false` | Allow sign-in at a plain `http://` address. LAN only. |
| `FRONTEND_PORT` | `8084` | Dashboard port. |
| `ANALYTICS` | `on` | Anonymous usage data, sent to the project. An admin can also turn it off in Settings. Set to `off` to send nothing. See [PRIVACY.md](PRIVACY.md). |
| `TRUST_PROXY_HOPS` | `1` | Proxies in front of the backend. Raise it only if you add your own reverse proxy. |

All settings: [configuration](https://wiki.homelabarr.com/guides/configuration/).

## Related repositories

| Repository | What it is |
|:--|:--|
| [Eight.ly](https://eight.ly) | Eight.ly OS, the NAS operating system from the same team. It uses the same app catalog. HomelabARR is the open-source way in. |
| [imogenlabs/homelabarr-mobile](https://github.com/imogenlabs/homelabarr-mobile) | The phone app that connects to your HomelabARR server |

## Contributing

Bug reports, app requests and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup and tests. Questions go to [Discord](https://discord.gg/Pc7mXX786x) or [r/homelabarr](https://www.reddit.com/r/homelabarr/).

## License

The code here is [MIT](LICENSE). The app catalog built into the backend image is [Apache-2.0](https://github.com/imogenlabs/eightly-templates/blob/main/LICENSE). It covers our own work there: app names, icons and much of each listing belong to their authors, and the catalog's [NOTICE](https://github.com/imogenlabs/eightly-templates/blob/main/NOTICE) says where they come from.

Made by [Imogen Labs](https://imogenlabs.ai).
