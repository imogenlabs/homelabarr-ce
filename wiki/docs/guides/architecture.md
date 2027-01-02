# Architecture

!!! info "Who this page is for"
    Developers, contributors, and curious people who want to understand how HomelabARR works under the hood. **If you just want to use HomelabARR, you can skip this entirely** — the [Quick Start](quick-start.md) and [Web Dashboard](web-dashboard.md) guides have everything you need.

    If you're adding custom app templates, [CLI Bridge](cli-bridge.md) is the relevant page.
    If you want to contribute code, start with [Contributing](contributing.md).

---

## Security envelope

HomelabARR ships with authentication, rate limiting, CSRF protection, audit logging, container hardening, and a full set of security headers by default. See [Security](security.md) for the complete list of controls.

---

## The Big Picture

HomelabARR is two containers working together:

![System Architecture — shows the Browser, Frontend (nginx + React on port 8084), Backend (Node.js + Express on port 8092), CLI Bridge (reads the app catalog), Socket Proxy (talks to the host Docker socket), and the Deployed Apps. Data flows from Browser → Frontend → Backend → Socket Proxy → Docker → running containers.](../img/diagrams/system-architecture.png)

- **Frontend** (port 8084) — a React app served by nginx. This is what you see in your browser. It proxies all API calls to the backend via nginx.
- **Backend** (port 8092) — a Node.js/Express server. It reads the app catalog, talks to Docker through the socket proxy, handles authentication (JWT + API keys), and streams deployment output to your browser in real time via SSE.
- **App catalog** — standard Docker Compose templates from the public [Eight.ly app catalog](https://github.com/imogenlabs/eightly-templates), pinned in `catalog.lock` and built into the backend image at `/app/catalog`, plus your own templates in `apps/myapps/`. See [CLI Bridge](cli-bridge.md) for how they work.

---

## How Deployment Works

![Deployment Flow — six steps: (1) Click Deploy in the browser, (2) Backend loads YAML template, (3) Transform template for chosen mode (Standard strips Traefik labels; Traefik mode keeps them + adds proxy network; Authelia mode adds chain-authelia middleware), (4) docker compose up -d, (5) Backend streams Docker output via SSE, (6) Container is running.](../img/diagrams/deployment-flow.png)

```mermaid
sequenceDiagram
    autonumber
    participant B as 🌐 Browser
    participant F as 🎨 Frontend<br/>(nginx · :8084)
    participant A as ⚙️ Backend<br/>(Node.js · :8092)
    participant C as 📄 CLI Bridge<br/>(app catalog)
    participant D as 🐳 Docker<br/>(socket proxy)
    participant R as 📦 Running<br/>Container

    B->>F: Click Deploy<br/>(app: plex, mode: traefik)
    F->>A: POST /api/deploy<br/>{ app, mode, env }

    A->>C: Load Compose template<br/>catalog/media-video/mv-streaming/plex/docker-compose.yml
    C-->>A: Raw template

    Note over A: Transform for mode:<br/>• Standard → strip Traefik labels<br/>• Traefik → add proxy network + labels<br/>• Authelia → add chain-authelia middleware

    A->>A: Fill variables<br/>(TZ, PUID, data paths...)

    A->>D: docker compose up -d
    D->>D: Pull image if needed
    D-->>A: Stream output lines

    A-->>F: SSE stream<br/>(real-time progress)
    F-->>B: Live log output<br/>in deploy modal

    D->>R: Container starts
    D-->>A: Exit 0
    A->>D: Does it stay up?<br/>(health check, restarts)
    D-->>A: Healthy ✓
    A-->>F: SSE: { success: true }
    F-->>B: ✅ Running and healthy
```

??? tip "How to read this diagram"
    Each column is a component. Arrows show messages passing between them, top to bottom = time moving forward. The numbered steps match the list below.

When you click Deploy:

1. You pick an app and a mode (Standard, Traefik, or Traefik + Authelia)
2. Frontend sends a request to the backend: "deploy Plex in standard mode"
3. Backend loads the Plex Compose template from `catalog/media-video/mv-streaming/plex/docker-compose.yml`
4. Backend transforms the template for the chosen mode (see [CLI Bridge](cli-bridge.md) for details)
5. Fills in your settings (timezone, data path, user ID, etc.)
6. Runs `docker compose up -d`
7. Streams Docker output back to your browser in real time
8. Watches the container for up to two minutes, and tells you whether it runs, is still getting ready, or keeps stopping

---

## Network Modes

![Network Topology — Standard mode: Browser → App (direct port, bridge network). Traefik mode: Browser → Traefik (443, proxy network) → App. Authelia mode: Browser → Traefik → Authelia (auth check) → App. Docker socket connects the Backend to all running containers.](../img/diagrams/network-topology.png)

**Standard:** App binds to a port. You access it at `http://server:PORT`. No setup required, works immediately.

**Traefik:** App joins the `proxy` network. Traefik reads Docker labels and routes by hostname with automatic SSL. You get URLs like `https://jellyfin.yourdomain.com`.

**Traefik + Authelia:** Same as Traefik, but Authelia sits between Traefik and your app — requiring login with optional two-factor authentication before anyone can reach the container.

---

## Where Data Lives

```
/opt/appdata/           # Your apps' data (configs, databases, media indexes)
├── plex/
├── radarr/
├── sonarr/
└── ...

homelabarr-data/        # Docker volume — HomelabARR settings (users, sessions)
```

Back up `/opt/appdata/` and you've covered everything important.

---

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Frontend | React 19, shadcn/ui, Vite |
| Backend | Node.js, Express |
| Container management | Docker SDK (via socket) |
| Authentication | JWT tokens + `hlr_` API keys |
| Deployment streaming | Server-Sent Events (SSE) |
| Container images | [LinuxServer.io](https://linuxserver.io) + official images |
| CI/CD | GitHub Actions → GitHub Container Registry |

---

## CI/CD Pipeline

```
feature/* → dev branch → staging branch (1-week soak) → main branch
```

When code merges to `main`, GitHub Actions:
1. Builds multi-arch Docker images (amd64 + arm64)
2. Pushes to GitHub Container Registry (`ghcr.io/imogenlabs/`)
3. Deploys the wiki to GitHub Pages

If you run HomelabARR with Watchtower, it auto-pulls new images when they're published.

---

## Contributing

Want to add an app template, fix a bug, or improve the docs? See [Contributing](contributing.md) for the workflow. The short version: fork the repo, create a `feature/*` branch, deploy to dev to test, then open a PR against `staging`.
