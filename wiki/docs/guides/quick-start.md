# Quick Start

Get HomelabARR CE running on your server. One command does it all. If you would rather see each step, install it by hand.

You need a Linux server you can sign in to, and a user that can run `sudo`. Docker is installed for you.

!!! tip "Before you expose this to the internet"
    Read the [Security](security.md) guide to understand what ships by default and how to verify the security envelope on your deployment.

---

## One-Line Install (Recommended)

Works on Ubuntu, Debian and Fedora:

```bash
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
```

It asks nothing. When it finishes, it prints the address to open, the username, and your first password. Open that address and sign in, then [change the password](#change-your-password).

!!! info "What this script does"
    You can [review the script](https://github.com/imogenlabs/homelabarr-ce/blob/main/install-remote.sh) before running it. It:

    1. Installs Docker, `git` and `acl` if they are missing
    2. Downloads HomelabARR to `/opt/homelabarr`
    3. Creates the secret files and your first password
    4. Creates `/mnt/data`, the shared folder for media apps, if it is missing
    5. Saves your server's address in `/opt/homelabarr/.env`
    6. Starts HomelabARR and waits until it answers

**To update**, run the same command again. Your settings, apps and data stay as they are.

**Another port, or your own HTTPS address?** Add it before `bash`, on the first install:

```
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo FRONTEND_PORT=8085 bash
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo CORS_ORIGIN=https://homelabarr.example.com bash
```

---

## Install by Hand

The same steps, one at a time. These commands are for Ubuntu and Debian.

### Step 1: Install Docker

Already have Docker? Skip to the last command in this step.

```bash
curl -fsSL https://get.docker.com | sudo sh
```

This is Docker's official installer ([source](https://github.com/docker/docker-install)). It takes a few minutes. Then let your user run Docker, and install the two tools the setup needs:

```bash
sudo usermod -aG docker $USER
sudo apt-get install -y git acl
```

**Log out and back in** for that to take effect.

### Step 2: Download HomelabARR

```bash
sudo git clone https://github.com/imogenlabs/homelabarr-ce.git /opt/homelabarr
sudo chown -R $USER: /opt/homelabarr
cd /opt/homelabarr
```

Run every command below from this folder.

### Step 3: Create the secrets

```bash
bash scripts/init-secrets.sh
```

This creates the signing keys and prints the **first admin password** at the end. Keep it for Step 6. It is also saved in `/opt/homelabarr/secrets/default_admin_password`.

### Step 4: Create the shared media folder

Sonarr, Radarr and similar apps save there as user 1000:

```bash
sudo install -d -o 1000 -g 1000 /mnt/data
```

### Step 5: Save your address and start HomelabARR

Replace `YOUR-SERVER-IP` with your server's IP address, for example `192.0.2.100`. Not sure what it is? Run `hostname -I` and use the first address.

```bash
echo "CORS_ORIGIN=http://YOUR-SERVER-IP:8084" > .env
echo "ALLOW_PLAIN_HTTP=true" >> .env
sudo bash scripts/install-apparmor.sh
docker compose -f homelabarr.yml up -d
```

- **CORS_ORIGIN** is the address your browser uses. It must match exactly: same `http` or `https`, same IP or name, same port.
- **ALLOW_PLAIN_HTTP** lets you sign in at a plain `http://` address. Only use it on a network you trust. Behind an HTTPS reverse proxy (Traefik, Caddy, Nginx Proxy Manager), leave that line out and set `CORS_ORIGIN` to your `https://` address.
- **install-apparmor.sh** adds security profiles. On a server without AppArmor it does nothing.

The first start downloads the images, which takes a minute or two.

### Step 6: Sign in

Open `http://YOUR-SERVER-IP:8084` in your browser. Sign in as `admin` with the password from Step 3.

![The HomelabARR sign-in page](../img/screenshots/dark-login-modal.png)

---

## Change Your Password

The first password sits in a file on your server, so change it now. Click your username in the top right and set a new one.

---

## Deploy Your First App

1. Pick any app from the catalog — the **Popular** ones at the top, such as **Jellyfin**, are a good start
2. Click the **Deploy** button on the app card
3. Choose a deployment mode:
    - **Standard** — the simple option. The app gets a port, you access it at `http://YOUR-SERVER-IP:PORT`. No extra setup needed. **Pick this if you're not sure.**
    - **Traefik** — gives the app a real URL like `https://plex.yourdomain.com` with SSL. Requires a domain and Traefik. ([Setup guide](traefik-setup.md))
    - **Traefik + Authelia** — same as Traefik but adds a login page in front of the app
4. Click **Deploy** and watch it install in real time

![Deploy Modal](../img/screenshots/dark-deploy-modal-auth.png)

Your app is running. Open it at `http://YOUR-SERVER-IP:PORT`. The port is shown in the **Deployed Apps** tab.

---

## What Now?

You've got HomelabARR running. Here's what to explore next:

- **Browse the dashboard** — tap any category tab to see its apps grouped by subcategory
- **[Web Dashboard Guide](web-dashboard.md)** — learn what every button does
- **[Configuration](configuration.md)** — customize ports, paths, and settings
- **Want apps on a custom domain with SSL?** → [Traefik & Domain Setup](traefik-setup.md)

---

## Something Not Working?

### I see the dashboard but no apps load

Check the backend container logs (`docker logs homelabarr-backend`). The app catalog is built into the backend image at `/app/catalog`; if you overrode `CATALOG_PATH` or mounted over `/app/catalog`, make sure the catalog folder is present there. If you are running from source, run `node scripts/fetch-catalog.mjs` once to install the pinned catalog into `catalog/`.

### I get a CORS error or the API won't connect

The `CORS_ORIGIN` variable needs to match **exactly** how you access the dashboard in your browser.

```bash
# In /opt/homelabarr/.env. If you open http://192.0.2.100:8084, set:
CORS_ORIGIN=http://192.0.2.100:8084
```

Then apply it:

```bash
cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d
```

### I log in, then land straight back on the login screen

Your browser is on a plain `http://` address, but the login cookie is HTTPS-only, so the browser discards it. Either serve the dashboard over HTTPS, or (on a trusted LAN) add `ALLOW_PLAIN_HTTP=true` to `/opt/homelabarr/.env` and apply it:

```bash
cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d
```

The backend log says so too: look for `Login from a plain-HTTP page` in `docker logs homelabarr-backend`.

### `docker compose up` fails with "bind source path does not exist: .../secrets/..."

The secret files haven't been created yet. Run `bash scripts/init-secrets.sh` from `/opt/homelabarr`, then start again.

### Containers won't deploy — Docker connection error

The backend talks to Docker through the bundled `socket-proxy` container at `tcp://socket-proxy:2375`, so the backend itself doesn't need the Docker socket. Check that the proxy is healthy:

```bash
docker ps --filter name=homelabarr-socket-proxy
docker logs homelabarr-socket-proxy
```

### An app says "permission denied" on its folder in `/opt/appdata`

Most apps run as user 1000. Give that app's folder to it, for example for Sonarr:

```bash
sudo chown -R 1000:1000 /opt/appdata/sonarr
```

### Running in a Proxmox LXC container?

Docker inside LXC needs AppArmor disabled. On your **Proxmox host** (not inside the container), run:

```bash
echo 'lxc.apparmor.profile: unconfined' >> /etc/pve/lxc/YOUR-VMID.conf
```

Replace `YOUR-VMID` with your container's ID number (like `100` or `999`). Then restart the container from the Proxmox UI.
