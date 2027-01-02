# Web Dashboard

This is your home base. Everything you need to deploy and manage apps lives here.

**How to get there:** Open `http://YOUR-SERVER-IP:8084` in any browser.

**First login:** Username `admin`, with the password the installer printed. It is also saved on your server: `sudo cat /opt/homelabarr/secrets/default_admin_password`.

!!! danger "Change your password immediately"
    The first password sits in a file on your server. Before deploying any apps, click your username in the top right and set your own.

![Dashboard Overview — header bar shows the app count, then Port Manager, Help, theme toggle and your account on the right; category tabs run left to right below the header; search bar is below the tabs; app cards fill the rest of the page with app name, deployment badges (Traefik/Auth), category label, and a Deploy button.](../img/screenshots/dark-dashboard.png)

---

## What You're Looking At

The dashboard header has four controls:

- **Port Manager** — see which ports are taken on your server and find free ones
- **Help** — quick links to docs and Discord
- **Theme toggle** — switch between dark and light mode
- **Your account** — your username, which opens the account menu where you change your password

Below the header: a row of **category tabs** to filter the catalog, a **search bar** to find apps by name, and the **app cards** — one per app, showing the app name, deployment badges, and a Deploy button.

The dashboard opens on **Popular**: twelve apps most people come for, such as Plex, Jellyfin and Home Assistant. Every app follows from A to Z.

Below each app card: a **category tag** such as **Movies & TV** or **AI** and any capability badges — **Traefik** (supports reverse proxy + SSL) and **Auth** (supports Authelia authentication). Apps without these badges work in Standard mode only.

---

## Browsing Apps

The catalog's groups show up as tabs across the top. Tap any tab to see its apps below, grouped under their subcategory headings:

| Tab | What's in it |
|-----|-------------|
| **AI** | Ollama, Open WebUI, ComfyUI |
| **Backup** | Duplicati, Kopia |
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
| **My Apps** | Your own custom templates in `apps/myapps/` (shown when you add one) |

Special views:

- **Deployed Apps** — shows only the containers currently running on your server
- **Starred** — appears when you star apps to keep favorites handy
- **All Apps** — every app in the catalog

Use the **search bar** at the top to find apps by name, description, category, subcategory, or image across the whole catalog.

---

!!! info "An app is not in the list any more?"
    The catalog retires apps whose project has ended or that no longer work. HomelabARR does not offer those. One you already run keeps running, and you manage it under **Deployed Apps** as before.

## Deploying an App

1. Find the app you want — browse by category or search
2. Click the **Deploy** button on the app card
3. Pick a deployment mode:
    - **Standard** — the simple one. The app gets a port number, you access it at `http://your-server:PORT`. No extra setup needed. **Start here if you're not sure.** Apps that use your domain in their own settings, such as CF Companion, ask for it here too.
    - **Traefik** — gives the app its own URL like `https://plex.yourdomain.com` with free SSL. Requires a domain name and Traefik running on your server. ([Traefik setup guide](traefik-setup.md))
    - **Traefik + Authelia** — same as Traefik but adds a login page in front of the app for extra protection. Good for anything you expose to the internet.
4. Fill in any settings the app asks for. Many ask for nothing. If the app's usual port is already taken on your server, open **Advanced Configuration** and change its **Port** field: the app is then reachable on the port you typed. Deploying an app that is already running updates it in place, so its own port does not count as taken.
5. Click **Deploy** — watch it install in real time

Select **Suggest a fix** in the deploy dialog to open the app’s [template folder on GitHub](https://github.com/imogenlabs/eightly-templates) and propose a correction.

![Deploy Modal](../img/screenshots/dark-deploy-modal-auth.png)

### What happens when you click Deploy

You'll see a real-time progress feed showing Docker downloading the image and starting the container — not a spinner that leaves you guessing.

Then HomelabARR watches the app for up to two minutes to see whether it stays up:

- **Running and healthy:** the app's own health check passes.
- **Running:** it stays up. Not every app has a health check, so open it to be sure.
- **Started, and still getting ready:** some apps need a few minutes the first time.
- **It keeps stopping:** you see the reason and the app's last messages. The app stays under **Deployed Apps**, so you can read its full log, fix the setting and deploy again, or remove it.

You can send a deploy to the background. HomelabARR tells you how it ended.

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

First login: **admin**, with the password the installer printed (also saved in `/opt/homelabarr/secrets/default_admin_password`).

!!! danger "Change this before anything else"
    Click your username in the top right after signing in and set a new password.

### Two-Factor Sign-In

Optional. Signing in then also takes a 6-digit code from an app on your phone, such as 2FAS, Aegis or Google Authenticator.

1. Click your username → **Settings** → **Two-Factor**
2. Click **Turn on**, scan the QR code with the app, and type the code it shows
3. Save the 10 backup codes. Each one signs you in once if you lose your phone, and they are not shown again

To turn it off, open the same tab and type your password.

Lost your phone and your backup codes? Turn it off from your server, then sign in with your password:

```bash
sudo docker exec homelabarr-backend node server/disable-mfa.js admin
```

Replace `admin` with the username, if it is not yours.

### API Keys

For scripts, automation, or the mobile app. A key works until you delete it.

1. Sign in to the dashboard
2. Click your username → **API Keys**
3. Click **Generate New Key**
4. Copy the `hlr_` key — it's only shown once

!!! warning "Treat API keys like passwords"
    An API key gives full access to your HomelabARR instance — anything you can do in the dashboard, the key can do via the API. Keep it out of public repositories and revoke unused keys promptly.

Use it in API calls:

```bash
curl -H "Authorization: Bearer hlr_your_key_here" http://your-server:8084/api/auth/me
```

---

## Adding Your Own Apps

Got a Docker app that's not in the catalog? Drop it in `/opt/homelabarr/apps/myapps/`:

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

Restart HomelabARR (`sudo docker restart homelabarr-backend`) and refresh the dashboard. Your app shows up in the **My Apps** tab. You can use the same variables (`${TZ}`, `${APPFOLDER}`, etc.) that built-in apps use. See the [CLI Bridge guide](cli-bridge.md) for the full variable list.

---

## Dark Mode

Click the sun/moon icon in the header to switch between dark and light mode, or it follows your system preference automatically.
