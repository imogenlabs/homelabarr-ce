# Traefik & Domain Setup

This guide is for when you're ready to go from `http://server-ip:PORT` to `https://plex.yourdomain.com` with automatic SSL certificates.

!!! info "This is optional"
    Traefik is completely optional. If you just want to deploy apps and access them by IP and port, skip this entirely and come back when you want custom domains.

!!! warning "Exposing services to the internet"
    If you make apps accessible outside your home network, use TLS (HTTPS) and enable authentication. Traefik + Authelia mode is the recommended setup for any internet-facing app. Don't expose an unauthenticated dashboard to the public internet. See [Security](security.md) for the headers nginx adds automatically.

---

## What You Need

- **A domain name** — around $10/year from Cloudflare, Namecheap, Google Domains, etc.
- **Cloudflare account** — free tier, manages your DNS (other providers work but Cloudflare is easiest for the DNS challenge)
- **Your server's public IP** — or use Cloudflare Tunnel if your ISP blocks ports

---

## How It Works

```
Someone types plex.yourdomain.com
→ Cloudflare DNS points to your server
→ Traefik (on your server) catches the request
→ Traefik routes it to the right container
→ SSL certificate handled automatically by Let's Encrypt
```

Set it up once — every new app you deploy in Traefik mode gets its own URL automatically.

---

## Step 1: Create the Docker Network

Traefik and your apps need to share a network:

```bash
sudo docker network create proxy
```

One command, one time only.

## Step 2: Set Up Cloudflare DNS

1. Log in to [Cloudflare](https://dash.cloudflare.com) and select your domain
2. Create an **API token**: My Profile → API Tokens → Create Token → "Edit zone DNS" template
3. Save the token — you'll need it below

For DNS records, wildcard is easiest — one record covers all subdomains:

| Type | Name | Content | Proxy status |
|------|------|---------|-------|
| A | `*` | Your server's public IP | ✅ Proxied |
| A | `@` | Your server's public IP | ✅ Proxied |

## Step 3: Install Traefik

Create the config directory:

```bash
sudo mkdir -p /opt/appdata/traefik/rules
sudo touch /opt/appdata/traefik/acme.json
sudo chmod 600 /opt/appdata/traefik/acme.json
```

Go to that folder and save your Cloudflare details in a `.env` file. Put your own email address and token in it:

```bash
cd /opt/appdata/traefik
printf 'CF_API_EMAIL=your@email.com\nCF_DNS_API_TOKEN=your-cloudflare-api-token\n' | sudo tee .env > /dev/null
sudo chmod 600 .env
```

Create `traefik-compose.yml` in the same folder (`sudo nano traefik-compose.yml`) with this in it:

```yaml
# traefik-compose.yml
services:
  traefik:
    image: traefik:v3.6
    container_name: traefik
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    ports:
      - 80:80
      - 443:443
    environment:
      - CF_API_EMAIL=${CF_API_EMAIL}
      - CF_DNS_API_TOKEN=${CF_DNS_API_TOKEN}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - /opt/appdata/traefik/acme.json:/acme.json
      - /opt/appdata/traefik/rules:/rules:ro
    command:
      - --providers.docker=true
      - --providers.docker.exposedbydefault=false
      - --entrypoints.web.address=:80
      - --entrypoints.https.address=:443
      - --entrypoints.web.http.redirections.entrypoint.to=https
      - --providers.docker.network=proxy
      - --providers.file.directory=/rules
      # The apps in the catalog ask for this certificate resolver by name. Keep it as "cloudflare".
      - --certificatesresolvers.cloudflare.acme.dnschallenge=true
      - --certificatesresolvers.cloudflare.acme.dnschallenge.provider=cloudflare
      - --certificatesresolvers.cloudflare.acme.email=${CF_API_EMAIL}
      - --certificatesresolvers.cloudflare.acme.storage=/acme.json
    networks:
      - proxy

networks:
  proxy:
    external: true
```

!!! warning "Keep secrets out of version control"
    The `.env` file holds your Cloudflare token. Never paste the token into the YAML file or share the `.env` file.

Start Traefik:

```bash
sudo docker compose -f traefik-compose.yml up -d
```

## Step 4: Deploy Apps with Traefik Mode

In the HomelabARR dashboard:

1. Click **Deploy** on any app
2. Choose **Traefik** as the deployment mode
3. Enter your domain name when prompted (e.g., `yourdomain.com`)
4. Click Deploy

Traefik automatically detects the new container, requests an SSL certificate from Let's Encrypt, and starts routing `https://appname.yourdomain.com` to it. No manual config needed.

---

## Adding Authelia (Recommended for Internet-Facing Apps)

Authelia puts a login page in front of your apps. Instead of anyone being able to hit `https://radarr.yourdomain.com`, they have to authenticate first — with optional two-factor authentication.

Do this after the steps above. In every command, replace `yourdomain.com` with your domain.

### Step 1: Create the login

Choose the password you will sign in with, and put it in the first command in place of `choose-a-password`:

```bash
HASH=$(sudo docker run --rm authelia/authelia:4.39 authelia crypto hash generate argon2 --password 'choose-a-password' | sed 's/^Digest: //')
sudo mkdir -p /opt/appdata/authelia
sudo tee /opt/appdata/authelia/users_database.yml > /dev/null <<EOF
users:
  admin:
    displayname: Admin
    password: '$HASH'
    email: admin@yourdomain.com
EOF
```

### Step 2: Write its settings

```bash
sudo tee /opt/appdata/authelia/configuration.yml > /dev/null <<'EOF'
authentication_backend:
  file:
    path: /config/users_database.yml
access_control:
  default_policy: one_factor
session:
  cookies:
    - domain: yourdomain.com
      authelia_url: https://auth.yourdomain.com
storage:
  local:
    path: /config/db.sqlite3
notifier:
  filesystem:
    filename: /config/notification.txt
EOF
sudo tee /opt/appdata/authelia/.env > /dev/null <<EOF
AUTHELIA_SESSION_SECRET=$(openssl rand -hex 32)
AUTHELIA_STORAGE_ENCRYPTION_KEY=$(openssl rand -hex 32)
AUTHELIA_IDENTITY_VALIDATION_RESET_PASSWORD_JWT_SECRET=$(openssl rand -hex 32)
EOF
sudo chmod 600 /opt/appdata/authelia/.env
```

To ask for a second factor as well, change `one_factor` to `two_factor`. Authelia writes the setup code to `/opt/appdata/authelia/notification.txt`, because this setup sends no email.

### Step 3: Tell Traefik about it

```bash
sudo tee /opt/appdata/traefik/rules/authelia.yml > /dev/null <<'EOF'
http:
  middlewares:
    chain-authelia:
      forwardAuth:
        address: http://authelia:9091/api/authz/forward-auth
        trustForwardHeader: true
        authResponseHeaders: [Remote-User, Remote-Groups, Remote-Name, Remote-Email]
EOF
```

### Step 4: Start it

```bash
sudo tee /opt/appdata/authelia/docker-compose.yml > /dev/null <<'EOF'
services:
  authelia:
    image: authelia/authelia:4.39
    container_name: authelia
    restart: unless-stopped
    env_file: .env
    volumes:
      - /opt/appdata/authelia:/config
    labels:
      - traefik.enable=true
      - traefik.http.routers.authelia.rule=Host(`auth.yourdomain.com`)
      - traefik.http.routers.authelia.entrypoints=https
      - traefik.http.routers.authelia.tls.certresolver=cloudflare
      - traefik.http.services.authelia.loadbalancer.server.port=9091
    networks:
      - proxy
networks:
  proxy:
    external: true
EOF
sudo docker compose -f /opt/appdata/authelia/docker-compose.yml up -d
```

Open `https://auth.yourdomain.com` and sign in as `admin`. From now on, apps you deploy ask for this login first.

!!! warning "Apps you deployed earlier"
    An app you deployed in Traefik mode before you set up Authelia has no login yet. Deploy it again to add one. Its data stays.

---

## CF Companion (Auto DNS)

Manually adding Cloudflare DNS records every time you deploy gets old fast. Search for **CF Companion** in the dashboard and deploy it — it watches for new containers with Traefik labels and automatically creates the DNS records. Set it once and forget it.

---

## No Public IP? No Problem

- **Cloudflare Tunnel** — in the catalog as `Cloudflared`. Creates a secure outbound tunnel through Cloudflare so you don't need to open any ports. Works even with CGNAT.
- **Tailscale / WireGuard** — access your server over a VPN from anywhere without exposing it publicly.
