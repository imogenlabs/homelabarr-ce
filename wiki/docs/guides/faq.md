# FAQ & Troubleshooting

---

## Before Installing

### What is HomelabARR CE?

HomelabARR CE (Community Edition) is a free, open-source dashboard for deploying and managing Docker containers on your own server. It comes with thousands of pre-configured apps from the public [Eight.ly app catalog](https://github.com/imogenlabs/eightly-templates) — media servers, download clients, AI tools, and more. Just click Deploy.

### What do I need to run it?

| Component | Minimum |
|-----------|---------|
| OS | Ubuntu 22.04+ / Debian 12+ / any Docker-capable Linux |
| CPU | 2 cores |
| RAM | 4 GB |
| Disk | 20 GB |
| Docker | 24.0+ with Compose v2 |

Both **x86_64** and **ARM64** are supported — runs on Raspberry Pi 4/5, standard Intel/AMD servers, Apple Silicon Macs, and ARM cloud instances.

### I'm new to Docker. Can I still use this?

Yes — that's the point. HomelabARR was built so you don't have to write Docker Compose files just to run Plex or Nextcloud. The dashboard handles all of that. You run one command to install it. The [Quick Start guide](quick-start.md) shows it.

### How is this different from Portainer?

Portainer is a general Docker management tool — powerful, but you need to know what you want to run. HomelabARR gives you a curated catalog of thousands of homelab apps with one-click deployment. Think of it as an app store for your server. They work great together — Portainer is even in the catalog.

### Can I use it without Docker?

No. HomelabARR runs as Docker containers and deploys Docker containers. Docker is required.

### Is it free?

CE (Community Edition) is 100% free and open source. The code is MIT licensed, and the app catalog inside it is Apache-2.0. There's also a paid [HomelabARR Mobile](https://homelabarr.com/#editions) app for managing your CE instance from your phone.

---

## After Installing

### The dashboard loads but no apps show up ("Failed to load applications")

Check the backend container logs (`docker logs homelabarr-backend`). The app catalog is built into the backend image at `/app/catalog`; if you overrode `CATALOG_PATH` or mounted over `/app/catalog`, make sure the catalog folder is present there. If you are running from source, run `node scripts/fetch-catalog.mjs` once to install the pinned catalog into `catalog/`.

### I get a CORS error or API calls fail after login

`CORS_ORIGIN` must match **exactly** how you access the dashboard in your browser — same protocol, IP or hostname, and port.

Set it in `/opt/homelabarr/.env`:

```
CORS_ORIGIN=http://192.0.2.100:8084
```

Then apply it:

```bash
cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d
```

Common mistake: `CORS_ORIGIN=http://server-hostname:8084` but you browse to `http://192.0.2.100:8084`. They must be identical.

### "Port already in use"

Something else is already using port 8084. Find it:

```bash
sudo ss -tlnp | grep 8084
```

Or pick another port for HomelabARR. Change both lines in `/opt/homelabarr/.env`:

```
FRONTEND_PORT=8085
CORS_ORIGIN=http://YOUR-SERVER-IP:8085
```

Then apply it:

```bash
cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d
```

### I log in and land straight back on the login screen

You're on a plain `http://` address and the login cookie is HTTPS-only, so the browser drops it. Serve the dashboard over HTTPS, or on a trusted LAN add `ALLOW_PLAIN_HTTP=true` to `/opt/homelabarr/.env` and apply it:

```bash
cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d
```

Safari can also show a blank page in this situation, for the same reason.

### The dashboard shows its loading spinner for a few seconds

The backend allows each address about 100 requests a minute. If you refresh a lot, or several tabs and scripts share one address, it asks the dashboard to slow down. The dashboard keeps you signed in, waits the time the server asks for, and carries on. Older versions showed the login screen instead.

### `docker compose up` says "bind source path does not exist: .../secrets/..."

Run `bash scripts/init-secrets.sh` in `/opt/homelabarr` first. It creates the secret files the stack mounts, and prints the initial admin password.

### Docker connection errors

The shipped `homelabarr.yml` reaches Docker through the `socket-proxy` container at `tcp://socket-proxy:2375`; the backend doesn't mount the Docker socket itself. Check `docker logs homelabarr-socket-proxy` and that the proxy container is healthy.

### "View Logs" opens an empty dialog

Your socket proxy is denying the log read. Recent socket-proxy releases moved container log reads out of the general `CONTAINERS` permission into their own opt-in flag, which defaults to off, so `GET /containers/{id}/logs` comes back `403 Forbidden` and the viewer has nothing to show.

Add `ALLOW_LOGS=1` to the `socket-proxy` service's `environment:` block and recreate it:

```bash
docker compose -f homelabarr.yml up -d --force-recreate socket-proxy
```

The shipped `homelabarr.yml` already sets it. This affects you only if you wrote your own compose file or run your own proxy.

### Running in a Proxmox LXC container

Docker inside LXC needs AppArmor disabled at the Proxmox host level:

```bash
# Run on the Proxmox host, not inside the container
echo 'lxc.apparmor.profile: unconfined' >> /etc/pve/lxc/YOUR-VMID.conf
```

Replace `YOUR-VMID` with your container's ID (like `100`). Restart the LXC from the Proxmox UI.

---

## Deploying Apps

### An app I use is no longer in the list

The catalog retires apps whose project has ended or that no longer work, and HomelabARR stops offering them. Yours keeps running. Manage it under **Deployed Apps**: start, stop, restart, remove and logs all still work.

### What are the three deployment modes?

1. **Standard** — simplest. App gets a port, access it at `http://your-server:PORT`. No extra setup. **Choose this if you're not sure.**
2. **Traefik** — real URL like `https://plex.yourdomain.com` with automatic free SSL. Requires a domain and Traefik. ([Setup guide](traefik-setup.md))
3. **Traefik + Authelia** — same as Traefik, plus a login page in front of the app. Recommended for anything internet-facing.

### My deployed app isn't accessible

Work through these in order:

```bash
docker ps | grep app-name         # Is it running?
docker logs app-name --tail 30    # Any errors?
docker port app-name              # What port did it get?
sudo ufw allow PORT/tcp           # Firewall blocking it?
```

### Why does the deploy dialog ask me for a password?

Some apps protect themselves with a password or secret: n8n, Flowise and aria2 among them. HomelabARR never fills one in for you, because a default would be the same on every install and anyone could look it up. Type one in the dialog; the deploy will not start while it is empty.

### I deployed n8n, Flowise or aria2 before v2.6.5. Is my password safe?

Maybe not. Before v2.6.5, leaving the password empty gave n8n and Flowise the password `changeme` and aria2 the secret `homelabarr`. Updating HomelabARR does not change apps that are already running. After you update, the dashboard shows a red banner naming any app that still uses one. To fix it, deploy the app again from the catalog and type your own password; its data is kept.

### Can I deploy without the web UI?

Yes. Every app in the public [Eight.ly app catalog](https://github.com/imogenlabs/eightly-templates) is a standard Docker Compose file (`<group>/<subcategory>/<app>/docker-compose.yml`). Download the catalog and you can run any template directly:

```bash
git clone --depth 1 https://github.com/imogenlabs/eightly-templates.git
cd eightly-templates/media-video/mv-streaming/jellyfin
sudo env APPFOLDER=/opt/appdata POOL_ROOT=/mnt docker compose up -d
```

You can also deploy through the [API](api-reference.md).

---

## Security

### What's the first login?

Username `admin`, with the random password `scripts/init-secrets.sh` printed during setup (it's also in `./secrets/default_admin_password`). Change it right after your first login: click your username in the top right. Only the public demo has a known password, and it signs you in by itself.

### I lost my phone and cannot sign in

Use one of your backup codes. No codes either? [Turn two-factor off from your server](web-dashboard.md#two-factor-sign-in).

### Should I expose HomelabARR to the internet?

Only with authentication in front of it. Use Traefik + Authelia mode for any app you expose publicly. Never put an unauthenticated dashboard on the public internet.

### What are API keys and when should I use them?

API keys (`hlr_` prefix) are long-lived credentials for scripts, automation, and the mobile app. They don't expire until you revoke them. Use one for anything that is not a browser.

**Key rules:**
- Keep API keys out of public repositories
- Revoke keys for devices you no longer use (Dashboard → your username → API Keys → Delete)
- The full key is shown only once when created — save it somewhere safe

### How do I keep the Docker socket secure?

It already is. HomelabARR never touches the Docker socket itself. A small proxy container sits in between and allows only the Docker calls the dashboard needs. See [Security](security.md).

---

## Data & Backups

### Where's my data?

- **App configs and data**: `/opt/appdata/` — each deployed app gets its own subfolder
- **HomelabARR's own data** (users, API keys, sessions, activity): the Docker volumes `homelabarr-config`, `homelabarr-data` and `homelabarr-activity`
- **HomelabARR's keys and settings**: `/opt/homelabarr/secrets/` and `/opt/homelabarr/.env`

### How do I back up everything?

This stops your containers for a moment, so nothing changes while it is copied, and then starts the same ones again:

```bash
DOCKER=$(sudo docker info -f '{{.DockerRootDir}}')
RUNNING=$(sudo docker ps -q)
sudo docker stop $RUNNING
sudo sh -c "umask 077 && tar --acls --numeric-owner --exclude=volumes/metadata.db --exclude=volumes/backingFsBlockDev -czf /root/homelabarr-backup.tar.gz -C / opt/appdata opt/homelabarr/secrets opt/homelabarr/.env opt/homelabarr/apps/myapps -C $DOCKER volumes"
sudo docker start $RUNNING
```

It holds your apps' settings and data, your HomelabARR accounts and keys, and your own app files. Your media in `/mnt/data` is not in it. Copy `/root/homelabarr-backup.tar.gz` to another machine and keep it private.

### How do I restore a backup?

Restore onto a new server, before you add any apps to it. Install HomelabARR first and put the backup at `/root/homelabarr-backup.tar.gz`.

!!! danger "This replaces what is on the server"
    It overwrites the accounts, the settings, and the data of every app that is in the backup. If the server already runs apps whose data you want to keep, do not restore there.

It stops everything first, so nothing is written to while it is replaced:

```bash
cd /opt/homelabarr
DOCKER=$(sudo docker info -f '{{.DockerRootDir}}')
sudo docker stop $(sudo docker ps -q)
sudo docker compose -f homelabarr.yml down --volumes
sudo docker compose -f homelabarr.yml up --no-start
sudo tar --acls --numeric-owner -xzf /root/homelabarr-backup.tar.gz -C / opt
sudo tar --acls --numeric-owner -xzf /root/homelabarr-backup.tar.gz -C $DOCKER volumes
sudo docker compose -f homelabarr.yml up -d
```

If the server has a new address, change `CORS_ORIGIN` in `/opt/homelabarr/.env` and run the last command again. Then deploy your apps again from the dashboard. They find their old data.

### How do I update to the latest version?

Run the install command again:

```bash
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
```

It updates HomelabARR in `/opt/homelabarr` to the newest [release](https://github.com/imogenlabs/homelabarr-ce/releases) and restarts it. Your settings, apps and data are untouched. It also works if you installed HomelabARR by hand in that folder.

When the version changes, it first saves a copy of HomelabARR's own data (accounts, settings and activity) in `/opt/homelabarr/backups`, and keeps the newest three.

### How do I go back to an earlier version?

Put the version you want in `/opt/homelabarr/.env`, without a `v`, and run the install command again. For example, for 2.9.0:

```bash
echo 'HOMELABARR_VERSION=2.9.0' | sudo tee -a /opt/homelabarr/.env
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
```

HomelabARR stays at that version until you delete the line and run the install command once more.

---

## Advanced Topics

### Can I add my own apps?

Yes. Create a Docker Compose file in `/opt/homelabarr/apps/myapps/`:

```yaml
# /opt/homelabarr/apps/myapps/my-app.yml
services:
  my-app:
    image: my-image:latest
    container_name: my-app
    restart: unless-stopped
    ports:
      - 9000:9000
    environment:
      - TZ=${TZ}
    volumes:
      - ${APPFOLDER}/my-app:/config
```

Restart HomelabARR (`sudo docker restart homelabarr-backend`), refresh the dashboard, and your app shows up in **My Apps**. See [CLI Bridge](cli-bridge.md) for all available `${VARIABLE}` placeholders.

### How does authentication work?

The dashboard signs you in with cookies that renew while you use it. Scripts, automation and the mobile app use API keys (`hlr_` prefix, valid until you delete them). See [API Reference](api-reference.md) for full details.

### Can I disable the login screen?

No. HomelabARR controls Docker on your server, so anyone who could open it could run anything. If you set `AUTH_ENABLED=false` in a standard install, the backend refuses to start and says so in `sudo docker logs homelabarr-backend`. Take the line out of `/opt/homelabarr/.env` and start it again.

---

## Getting Help

- **[Discord](https://discord.gg/Pc7mXX786x)** — fastest, someone's usually around — ask in #help
- **[GitHub Issues](https://github.com/imogenlabs/homelabarr-ce/issues)** — bug reports
- **[GitHub Discussions](https://github.com/imogenlabs/homelabarr-ce/discussions)** — questions and feature requests
- **[homelabarr.com](https://homelabarr.com)** — product page
