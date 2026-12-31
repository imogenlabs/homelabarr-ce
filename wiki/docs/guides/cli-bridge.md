# CLI Bridge

The CLI Bridge is how the dashboard knows about its apps. It reads the app catalog that is built into the backend image, plus any of your own Compose files in `apps/myapps/`, and turns them into the browsable, deployable list you see in the UI.

!!! info "Who this page is for"
    Developers who want to understand where apps come from and how templates work, or anyone adding their own apps in `apps/myapps/`. You don't need to read this to use HomelabARR.

    For day-to-day usage: the [Web Dashboard](web-dashboard.md) guide covers adding your own apps in one paragraph.
    For the broader system: see [Architecture](architecture.md).
    To add or fix an app in the catalog: see [Contributing](contributing.md).

---

## Where the Apps Come From

HomelabARR's apps come from the public Eight.ly app catalog, [imogenlabs/eightly-templates](https://github.com/imogenlabs/eightly-templates). It holds thousands of apps, and the same templates power the App Store in Eight.ly OS. A fix made there reaches both products.

The catalog is pinned, not live:

- `catalog.lock` at the root of the repo names the catalog release the backend is built with: the repository, the release tag, its commit and the sha256 of its archive.
- When the backend image is built, `scripts/fetch-catalog.mjs` downloads that release, checks the archive against the sha256, checks that the number of apps matches the catalog's own `catalog-stats.json`, and installs it into `catalog/` (inside the image: `/app/catalog`). Either mismatch fails the build.
- Nothing is downloaded on your machine when HomelabARR runs. The apps you see are the ones in the image you pulled.

Once a week a GitHub workflow (`.github/workflows/catalog-bump.yml`) checks for a newer catalog release. When there is one, it opens a pull request that moves `catalog.lock` to it. Merging that pull request ships the newer apps with the next image.

---

## How It Works

When the backend starts, it:

1. Reads every app folder in the catalog (`/app/catalog`, or wherever `CATALOG_PATH` points)
2. Reads your own Compose files in `apps/myapps/`
3. Makes them available to the dashboard through the API, with the catalog's groups as the category tabs
4. When you click Deploy, takes the app's Compose file, transforms it for your chosen mode, fills in variables, and runs `docker compose up -d`

---

## Catalog Folder Layout

The catalog keeps one folder per app: `<group>/<subcategory>/<app>/`.

```
catalog/
├── ai/
├── backup/
├── downloaders/
│   └── dl-torrent/
│       └── qbittorrent/
├── media-video/
│   ├── mv-pvr/
│   │   └── sonarr/
│   └── mv-streaming/
│       └── plex/
│           ├── docker-compose.yml   # the template
│           ├── metadata.json        # name, description, links
│           └── icon.png             # the card icon
├── network/
├── tools/
└── …
```

- The **group** folders (AI, Backup, Cloud, Crypto, Downloaders, Game Servers, Home Automation, Media, Movies & TV, Network, Other, Productivity, Security, Tools) are the category tabs across the top of the dashboard.
- The **subcategory** folders are the headings inside a tab (for example *DVR & Recording*, *Media Servers*, and *Transcoding* under Movies & TV).
- The **app** folder holds `docker-compose.yml`, `metadata.json` and an icon.

Templates are used as they are. To change one, change it in the catalog (see [Contributing](contributing.md)).

---

## App IDs

Every app has an id the API and the CLI use:

| Where the app lives | Its id | Example |
|---------------------|--------|---------|
| The catalog | The app's folder name | `sonarr`, `plex` |
| `apps/myapps/` | `myapps-` plus the file name without `.yml` | `apps/myapps/my-app.yml` → `myapps-my-app` |

An id from before the catalog, such as `media-servers-plex`, leads to the catalog app of the same name.

An app with `"deprecated": true` in its `metadata.json` has been retired. It is left out of the list, but its id still works, so one you already run can be stopped, removed and have its logs read.

---

## Template Format

Each app is a standard Docker Compose file with `${VARIABLE}` placeholders. Here's a typical example:

```yaml
services:
  radarr:
    image: lscr.io/linuxserver/radarr:latest
    container_name: radarr
    restart: unless-stopped
    ports:
      - 7878:7878
    environment:
      - PUID=${PUID:-1000}
      - PGID=${PGID:-1000}
      - TZ=${TZ:-UTC}
    volumes:
      - ${APPFOLDER}/radarr/config:/config
    labels:
      - traefik.enable=true
      - traefik.http.routers.radarr-rtr.rule=Host(`radarr.${DOMAIN}`)
      - traefik.http.routers.radarr-rtr.tls.certresolver=cloudflare
      - traefik.http.services.radarr-svc.loadbalancer.server.port=7878
```

Catalog templates name their Traefik certificate resolver `cloudflare`. HomelabARR's Traefik defines `cloudflare` alongside its own `dns-cloudflare`: same Cloudflare account, same `acme.json`. See [Traefik Setup](traefik-setup.md).

### Available Variables

| Variable | Default | What it does |
|----------|---------|-------------|
| `${TZ}` | `UTC` | Timezone (e.g., `America/New_York`) |
| `${PUID}` / `${PGID}` | `1000` | User and group ID for file permissions |
| `${APPFOLDER}` | `/opt/appdata` | Where app data gets stored |
| `${POOL_ROOT}` | `/mnt` | Shared storage root for media and downloads |
| `${DOMAIN}` | `localhost` | Your domain for Traefik routing |
| `${DOCKERNETWORK}` | set by mode | Docker network (injected automatically based on deploy mode) |

Any other `${NAME}` a template uses in `environment`, `command`, `dns` or an inline `configs` file becomes a field in the Deploy dialog. Without a fallback (`${NAME:-value}`) it is required. A name also used in `image`, `volumes`, `ports`, `security_opt` or `labels` is never offered. The password of a Redis or Valkey cache the template runs for itself is optional: leave it empty and HomelabARR generates one for each deploy.

An app that publishes port 53 also asks for your server's IP address, because the server's own DNS service usually holds that port on `127.0.0.53`.

Templates with inline `configs` content cannot be installed yet. Compose writes that file into the container, and the socket proxy does not allow it.

---

## What Happens During Deployment

The bridge transforms the template differently depending on which mode you pick:

**Standard mode:**
- Publishes the app's web port when the template names it only in a Traefik label
- Creates the shared media folder if it is missing
- Strips out all `traefik.*` labels
- Removes any external networks
- Sets network to bridge (direct port access)
- Result: `http://server:PORT`

**Traefik mode:**
- Deploys the template as-is
- Adds the `proxy` network
- Traefik picks it up via Docker labels and starts routing
- Result: `https://appname.yourdomain.com` with automatic SSL

**Traefik + Authelia mode:**
- Same as Traefik
- Adds `chain-authelia` middleware to the Traefik router
- Authelia intercepts requests and requires login before passing through
- Result: `https://appname.yourdomain.com` with authentication gate

---

## Adding Your Own Apps

1. Create `apps/myapps/my-app.yml`
2. Use the template format above — standard Docker Compose with `${VARIABLE}` placeholders
3. Restart the backend and refresh the dashboard — your app shows up in the **My Apps** tab, with the id `myapps-my-app`

Only `apps/myapps/` is read.

!!! tip "Test in Standard mode first"
    Get your custom app working in Standard mode before adding Traefik labels. Easier to debug one thing at a time.

!!! tip "Sharing an app with everyone"
    If your template works well and others would benefit, add it to the catalog with a pull request to [eightly-templates](https://github.com/imogenlabs/eightly-templates). It then reaches HomelabARR and Eight.ly OS alike. See [Contributing](contributing.md).
