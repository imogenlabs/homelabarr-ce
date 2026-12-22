<p align="center">
  <img src="img/mascot-600.webp" alt="HomelabARR" width="180" style="max-width: 180px;">
</p>

# HomelabARR CE

**Simplify self-hosting with an easy-to-use dashboard for thousands of apps.**

Browse the App Store by category or search for an app like Jellyfin. Select **Deploy** to review its settings and choose how to connect.

![HomelabARR App Store with category filters, search, and the full catalog](img/screenshots/light-dashboard.png#only-light)
![HomelabARR App Store with category filters, search, and the full catalog](img/screenshots/dark-dashboard.png#only-dark)

You shouldn't need to wrestle with Docker Compose files and YAML syntax just to run Plex, Nextcloud, or Pi-hole. HomelabARR CE is a free, open-source dashboard that deploys thousands of self-hosted apps with one click — media servers, download clients, AI tools, home automation, and more.

Whether you just bought your first server or you've been running a homelab for years, HomelabARR meets you where you are. Start with the GUI, grow into the CLI and API when you're ready.

!!! info "What you need to get started"
    A Linux server with Docker installed. That's it. If you don't have Docker yet, the [Quick Start guide](guides/quick-start.md) covers it in the first step.

!!! danger "Change the admin password"
    `scripts/init-secrets.sh` prints a random password for `admin` (also saved in `secrets/default_admin_password`). Change it right after your first login.

## Quick Start

```bash
# 1. Clone the repo
git clone https://github.com/imogenlabs/homelabarr-ce.git /opt/homelabarr
cd /opt/homelabarr

# 2. Create the secrets (prints the initial admin password)
bash scripts/init-secrets.sh

# 3. Create the shared media folder
sudo install -d -o 1000 -g 1000 /mnt/data

# 4. Set the dashboard address (plain http:// needs ALLOW_PLAIN_HTTP=true)
export CORS_ORIGIN=http://YOUR-SERVER-IP:8084
export ALLOW_PLAIN_HTTP=true

# 5. Start HomelabARR
sudo bash scripts/install-apparmor.sh   # AppArmor hosts only
docker compose -f homelabarr.yml up -d
```

Open **http://YOUR-SERVER-IP:8084** and log in as `admin` with the password `scripts/init-secrets.sh` printed. Then **change your password right away**.

→ [Full Quick Start Guide](guides/quick-start.md){ .md-button .md-button--primary }

## What You Get

- **Thousands of apps** from the public [Eight.ly app catalog](https://github.com/imogenlabs/eightly-templates) — ready to deploy in one click
- **Three deployment modes** — Local (direct ports), Traefik (reverse proxy + SSL), Traefik + Authelia (SSO/MFA)
- **Real-time deployment** — watch container pulls and startup via Server-Sent Events
- **Container management** — start, stop, restart, remove, and view logs from the dashboard
- **Port Manager** — see what ports are in use, find available ones
- **Dark mode** — automatic or manual toggle
- **API key authentication** — generate `hlr_` prefixed keys for programmatic access
- **Mobile app** — optional iOS/Android companion for quick monitoring on the go
- **Mobile-responsive** — works on phones and tablets without the app

## App Categories

The catalog's groups show up as category tabs across the top of the dashboard, with subcategories inside each tab:

| Category | Examples |
|----------|----------|
| **AI** | Ollama, Open WebUI, ComfyUI |
| **Backup** | Duplicati, Restic |
| **Cloud** | Nextcloud, Syncthing |
| **Crypto** | Bitcoin Knots, Monero GUI |
| **Downloaders** | qBittorrent, SABnzbd, Deluge |
| **Game Servers** | Minecraft, Valheim |
| **Home Automation** | Frigate, Mosquitto |
| **Media** | Immich, Prowlarr, Tautulli, Calibre-Web, Navidrome |
| **Movies & TV** | Plex, Jellyfin, Emby, Sonarr, Radarr, Bazarr |
| **Network** | Traefik, Caddy, AdGuard Home |
| **Other** | LubeLogger, Baby Buddy |
| **Productivity** | BookStack, Paperless-ngx, n8n |
| **Security** | Authelia, Vaultwarden, Pi-hole, WireGuard |
| **Tools** | Portainer, Dozzle, Uptime Kuma |
| **My Apps** | Your own custom Docker Compose templates in `apps/myapps/` |

## Requirements

| Component | Minimum |
|-----------|---------|
| OS | Ubuntu 22.04+ / Debian 12+ / any Docker-capable Linux |
| CPU | 2 cores |
| RAM | 4 GB |
| Disk | 20 GB |
| Docker | 24.0+ with Compose v2 |

!!! success "Multi-architecture support"
    HomelabARR CE images are built for both **x86_64 (amd64)** and **ARM64 (aarch64)** — runs on Raspberry Pi 4/5, Apple Silicon, AWS Graviton, and standard x86 servers.

## Built With LinuxServer.io

The majority of our app catalog uses [LinuxServer.io](https://linuxserver.io) container images — the gold standard for self-hosted Docker containers. We're proud to be a sponsor. If you love what they do, [consider supporting them too](https://www.linuxserver.io/donate).

## Links

- [HomelabARR](https://homelabarr.com) — Product home
- [GitHub](https://github.com/imogenlabs/homelabarr-ce)
- [Discord](https://discord.gg/Pc7mXX786x) — Get help, share your setup
- [Demo](https://demo.homelabarr.com) — Try it live (login: admin/admin)
- [Imogen Labs](https://imogenlabs.ai) — Built by Imogen Labs
- [Developer](https://mjashley.com)
