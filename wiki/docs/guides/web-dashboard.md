# Web Dashboard

This is your home base. Everything you need to deploy and manage apps lives here.

**How to get there:** Open `http://YOUR-SERVER-IP:8084` in any browser.

**Default login:** Username `admin`, Password `admin`.

!!! danger "Change your password immediately"
    The default credentials are well-known. Before deploying any apps, sign in and update your password from the user menu in the top right.

![Dashboard Overview — header bar shows the app count, then Port Manager, Help, theme toggle and your account on the right; category tabs run left to right below the header; search bar is below the tabs; app cards fill the rest of the page with app name, deployment badges (Traefik/Auth), category label, and a Deploy button.](../img/screenshots/dark-dashboard.png)

---

## What You're Looking At

The dashboard header has four controls:

- **Port Manager** — see which ports are taken on your server and find free ones
- **Help** — quick links to docs and Discord
- **Theme toggle** — switch between dark and light mode
- **Your account** — your username, which opens the account menu where you change your password

Below the header: a row of **category tabs** to filter the catalog, a **search bar** to find apps by name, and the **app cards** — one per app, showing the app name, deployment badges, and a Deploy button.

Below each app card: a **category tag** (e.g., `media-video`, `ai`) and any capability badges — **Traefik** (supports reverse proxy + SSL) and **Auth** (supports Authelia authentication). Apps without these badges work in Standard mode only.

---

## Browsing Apps

The catalog's groups show up as tabs across the top. Tap any tab to see its apps below, grouped under their subcategory headings:

| Tab | What's in it |
|-----|-------------|
| **AI** | Ollama, Open WebUI, ComfyUI, Stable Diffusion, LocalAI |
| **Backup** | Duplicati, Rsnapshot, Restic |
| **Cloud** | Nextcloud, Syncthing, Immich, file transfer |
| **Crypto** | Nodes, wallets, and self-hosted tools |
| **Downloaders** | qBittorrent, SABnzbd, NZBGet, Deluge, indexers |
| **Game Servers** | Minecraft, Valheim, Palworld, management panels |
| **Home Automation** | Home Assistant, Frigate, Mosquitto, sensors |
| **Media** | Prowlarr, Tautulli, Komga, Calibre-Web, music and photos |
| **Video** | Plex, Jellyfin, Emby, Sonarr, Radarr, Bazarr |
| **Network** | Traefik, Caddy, WireGuard, DNS, messaging |
| **Productivity** | BookStack, Paperless-ngx, n8n, calendars, finance |
| **Security** | Authelia, Vaultwarden, Pi-hole, AdGuard Home |
| **Tools** | Portainer, Dozzle, Uptime Kuma, Homepage, virtual desktops |
| **Other** | Analytics, recipes, health, maps, printing, and more |
| **My Apps** | Your own custom templates in `apps/myapps/` (shown when you add one) |

Special views:

- **Deployed Apps** — shows only the containers currently running on your server
- **Starred** — appears when you star apps to keep favorites handy
- **All Apps** — every app in the catalog

Use the **search bar** at the top to find apps by name, description, category, or image across the whole catalog.

---

## Deploying an App

1. Find the app you want — browse by category or search
2. Click the blue **Deploy** button on the app card
3. Pick a deployment mode:
    - **Standard** — the simple one. The app gets a port number, you access it at `http://your-server:PORT`. No extra setup needed. **Start here if you're not sure.** Apps that use your domain in their own settings, such as CF Companion, ask for it here too.
    - **Traefik** — gives the app its own URL like `https://plex.yourdomain.com` with free SSL. Requires a domain name and Traefik running on your server. ([Traefik setup guide](traefik-setup.md))
    - **Traefik + Authelia** — same as Traefik but adds a login page in front of the app for extra protection. Good for anything you expose to the internet.
4. Adjust any settings — timezone, data paths, etc. The defaults usually work fine. If the app's usual port is already taken on your server, open **Advanced Configuration** and change its **Port** field: the app is then reachable on the port you typed. Deploying an app that is already running updates it in place, so its own port does not count as taken.
5. Click **Deploy** — watch it install in real time

Each catalog app's deploy dialog also includes a **Run this on Eight.ly OS** link and a **Suggest a fix** link that opens that app's folder in [eightly-templates](https://github.com/imogenlabs/eightly-templates), so any template fix you propose reaches HomelabARR and Eight.ly OS alike.

![Deploy Modal](../img/screenshots/dark-deploy-modal-auth.png)

### What happens when you click Deploy

You'll see a real-time progress feed showing Docker downloading the image and starting the container — not a spinner that leaves you guessing. If something goes wrong, you see the actual error message here.

---

## Managing Running Apps

Click **Deployed Apps** to see everything currently running. For each container:

| Action | What it does |
|--------|-------------|
| **Start** | Start a stopped container |
| **Stop** | Graceful shutdown |
| **Restart** | Stop and start again — use this after config changes |
| **Remove** | Delete the container (your data in `/opt/appdata/` stays safe) |
| **Logs** | View the container's console output — useful for troubleshooting |

---

## Port Manager

Click **Port Manager** in the header to see every port in use by Docker containers on your server. Shows the port, which container is using it, and helps you avoid conflicts when deploying new apps.

---

## Signing In

The sign-in page is the first thing you see when you open the dashboard.

![Login Modal](../img/screenshots/dark-login-modal.png)

First login: **admin**, with the password `scripts/init-secrets.sh` printed during setup (also saved in `./secrets/default_admin_password`).

!!! danger "Change this before anything else"
    Click your username in the top right after signing in and set a new password.

### API Keys

For scripts, automation, or the mobile app — JWT tokens expire after a short time. API keys don't.

1. Sign in to the dashboard
2. Click your username → **API Keys**
3. Click **Generate New Key**
4. Copy the `hlr_` key — it's only shown once

!!! warning "Treat API keys like passwords"
    An API key gives full access to your HomelabARR instance — anything you can do in the dashboard, the key can do via the API. Keep it out of public repositories and revoke unused keys promptly.

Use it in API calls:

```bash
curl -H "Authorization: Bearer hlr_your_key_here" http://your-server:8092/applications
```

**When to use JWT vs API key:**

- **JWT token** (from `/auth/login`) — expires, good for short-lived scripts or testing
- **API key** (`hlr_`) — permanent until revoked, better for long-running scripts, the mobile app, and any automation that runs regularly

---

## Adding Your Own Apps

Got a Docker app that's not in the catalog? Drop it in `apps/myapps/`:

```yaml
# apps/myapps/my-app.yml
version: "3"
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

Refresh the dashboard — your app shows up in the **My Apps** tab. You can use the same variables (`${TZ}`, `${APPFOLDER}`, etc.) that built-in apps use. See the [CLI Bridge guide](cli-bridge.md) for the full variable list.

---

## Dark Mode

Click the sun/moon icon in the header to switch between dark and light mode, or it follows your system preference automatically.
