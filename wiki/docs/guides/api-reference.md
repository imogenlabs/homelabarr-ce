# API Reference

HomelabARR has a REST API for scripting, automation, and building integrations. Everything the dashboard does, the API can do too.

**Base URL:** your dashboard's address plus `/api`, for example `http://YOUR-SERVER-IP:8084/api` or `https://homelabarr.YOUR-DOMAIN/api`

!!! warning "Use HTTPS when you can"
    The examples use plain `http://`. Anyone on the same network can read an API key sent that way, so only do it on a network you trust. For anything else, put HomelabARR behind an HTTPS proxy such as [Traefik](traefik-setup.md) and use its `https://` address.

![API Request Lifecycle](../img/diagrams/request-lifecycle.png)

---

## Authentication

Send an API key with every request. It works until you delete it.

1. Sign in to the dashboard
2. Click your username, then **API Keys**, then **Generate New Key**
3. Copy the key. It starts with `hlr_` and is shown only once

```bash
export HLR_KEY=hlr_your_key_here
curl -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/auth/me
```

It answers with your username and role. The examples below use the same `HLR_KEY`.

!!! info "Signing in with a password"
    `/auth/login` sets browser cookies for the dashboard. It does not give scripts a token to use. Use an API key.

**Manage your keys:**

```bash
# Create another key
curl -X POST http://YOUR-SERVER-IP:8084/api/auth/api-keys \
  -H "Authorization: Bearer $HLR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"label": "my-script"}'

# List keys (the keys themselves are not shown again)
curl -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/auth/api-keys

# Delete a key
curl -X DELETE -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/auth/api-keys/KEY_ID
```

### Turn on two-factor sign-in

It is easier [in the dashboard](web-dashboard.md#two-factor-sign-in). These are the same steps for a script. It is optional, and set per user. Use a key that belongs to the user you are setting it up for. These requests carry your password and your setup secret, so use your `https://` address unless you are on a network you trust.

```bash
# 1. Get the setup link. Add its "secret" value to your authenticator app
curl -X POST -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/auth/mfa/setup

# 2. Within 5 minutes, send the 6-digit code the app shows
curl -X POST http://YOUR-SERVER-IP:8084/api/auth/mfa/verify \
  -H "Authorization: Bearer $HLR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"code": "123456"}'
```

The first answer has a `uri` with the secret in it, and a `qr` picture as a data URL you can open in a browser and scan. The second gives you 10 backup codes, shown only once. Save them. From then on the dashboard asks that user for a code. API keys keep working without one.

To turn it off, send the user's password:

```bash
curl -X POST http://YOUR-SERVER-IP:8084/api/auth/mfa/disable \
  -H "Authorization: Bearer $HLR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"password": "YOUR-PASSWORD"}'
```

---

## App Catalog

```bash
# Get all available apps
curl http://YOUR-SERVER-IP:8084/api/applications
```

Sample response:
```json
{
  "success": true,
  "source": "cli",
  "applications": {
    "media-video": [
      {
        "id": "plex",
        "name": "plex",
        "displayName": "Plex",
        "category": "media-video",
        "subcategory": "mv-streaming",
        "image": "lscr.io/linuxserver/plex:latest",
        "description": "Plex Media Server",
        "iconUrl": "/applications/plex/icon",
        "sourceUrl": "https://github.com/imogenlabs/eightly-templates/tree/main/media-video/mv-streaming/plex"
      }
    ]
  },
  "groups": [
    {
      "id": "media-video",
      "label": "Movies & TV",
      "subcategories": [{ "id": "mv-streaming", "label": "Media Servers" }]
    }
  ],
  "catalog": {
    "release": "catalog-2026.12.15.13",
    "commit": "1a84c34f85416d54e67a2c335617fcc009efc4d4"
  },
  "categories": ["media-video"],
  "totalApps": 1
}
```

Fetch a catalog app's icon directly:

```bash
curl http://YOUR-SERVER-IP:8084/api/applications/plex/icon
```

---

## Deploy an App

```bash
curl -X POST http://YOUR-SERVER-IP:8084/api/deploy \
  -H "Authorization: Bearer $HLR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "appId": "plex",
    "config": {},
    "mode": { "type": "standard" }
  }'
```

`config` holds the settings the Deploy dialog asks for, by name. Leave it empty (`{}`) for an app that asks for nothing.

**Mode options:** `standard`, `traefik`, or `authelia`

Returns a `deploymentId`. Ask how it is going:

```bash
curl -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/deployments/YOUR_ID/status
```

The answer is in `deployment`. `deployment.status` is `in-progress` until HomelabARR has seen whether the app stays up, which takes up to about two minutes, and then `completed` or `failed`. For a completed one, `deployment.check.state` says what it saw:

| `deployment.check.state` | Meaning |
|---|---|
| `healthy` | The app's own health check passes |
| `running` | It stays up. It has no health check of its own |
| `starting` | It runs, but was still getting ready when time was up |
| `unknown` | Docker could not be asked |

You can read your own deployments, and an admin can read all of them. HomelabARR forgets a finished one after an hour, and keeps at most the newest hundred; after that it answers `404`. Deploying an app that is still being deployed answers `409`.

---

## Manage Containers

```bash
# List all containers
curl -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/containers

# With CPU/memory stats
curl -H "Authorization: Bearer $HLR_KEY" "http://YOUR-SERVER-IP:8084/api/containers?stats=true"

# Start a stopped container
curl -X POST -H "Authorization: Bearer $HLR_KEY" \
  http://YOUR-SERVER-IP:8084/api/containers/CONTAINER_ID/start

# Stop a container
curl -X POST -H "Authorization: Bearer $HLR_KEY" \
  http://YOUR-SERVER-IP:8084/api/containers/CONTAINER_ID/stop

# Restart a container
curl -X POST -H "Authorization: Bearer $HLR_KEY" \
  http://YOUR-SERVER-IP:8084/api/containers/CONTAINER_ID/restart

# Remove a container
curl -X DELETE -H "Authorization: Bearer $HLR_KEY" \
  http://YOUR-SERVER-IP:8084/api/containers/CONTAINER_ID

# View container logs
curl -H "Authorization: Bearer $HLR_KEY" \
  http://YOUR-SERVER-IP:8084/api/containers/CONTAINER_ID/logs
```

---

## Check Ports

```bash
# All ports currently in use
curl -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/ports/check

# Find next available port in a range
curl -H "Authorization: Bearer $HLR_KEY" "http://YOUR-SERVER-IP:8084/api/ports/available?start=8000&end=9000"
```

---

## Health Check

```bash
curl http://YOUR-SERVER-IP:8084/api/health
```

Returns `200` with `{"status": "healthy"}` when everything is running. Returns `503` if Docker isn't accessible (catalog-only mode).

---

## User Management (Admin Only)

```bash
# Create a new user
curl -X POST http://YOUR-SERVER-IP:8084/api/auth/users \
  -H "Authorization: Bearer $HLR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"username": "viewer", "email": "viewer@example.com", "password": "a-strong-password", "role": "user"}'

# List all users
curl -H "Authorization: Bearer $HLR_KEY" http://YOUR-SERVER-IP:8084/api/auth/users
```

---

## Full Endpoint Reference

Endpoints grouped by function:

### Auth
| Method | Endpoint | Auth required | What it does |
|--------|----------|:---:|-------------|
| `POST` | `/auth/login` | No | Sign in to the dashboard (sets cookies) |
| `POST` | `/auth/logout` | Yes | Log out |
| `GET` | `/auth/me` | Yes | Get your profile |
| `POST` | `/auth/change-password` | Yes | Change password |
| `POST` | `/auth/users` | Admin | Create user |
| `GET` | `/auth/users` | Admin | List users |
| `POST` | `/auth/api-keys` | Yes | Create API key |
| `GET` | `/auth/api-keys` | Yes | List your API keys |
| `DELETE` | `/auth/api-keys/:id` | Yes | Delete an API key |

### Applications
| Method | Endpoint | Auth required | What it does |
|--------|----------|:---:|-------------|
| `GET` | `/applications` | No* | Full app catalog, category tabs (`groups`), and pinned `catalog` release |
| `GET` | `/applications/:appId/icon` | No | A catalog app's icon file |
| `POST` | `/deploy` | Yes* | Deploy an app |
| `GET` | `/deployments/:id/status` | Yes* | How a deployment is going |
| `GET` | `/stream/progress` | Yes | Deployment events for the dashboard (SSE) |
| `POST` | `/applications/:appId/stop` | Yes* | Stop a deployed app and remove its containers (its data stays) |
| `DELETE` | `/applications/:appId` | Yes* | Remove a deployed app; add `?removeVolumes=true` to delete its volumes too |
| `GET` | `/applications/:appId/logs` | Yes* | A deployed app's recent logs (`?lines=100`) |

`:appId` is the app's folder name in the catalog (such as `sonarr` or `plex`), or `myapps-<name>` for a template in `apps/myapps/`.

### Containers
| Method | Endpoint | Auth required | What it does |
|--------|----------|:---:|-------------|
| `GET` | `/containers` | Yes* | List containers |
| `POST` | `/containers/:id/start` | Yes* | Start container |
| `POST` | `/containers/:id/stop` | Yes* | Stop container |
| `POST` | `/containers/:id/restart` | Yes* | Restart container |
| `DELETE` | `/containers/:id` | Yes* | Remove container |
| `GET` | `/containers/:id/logs` | Yes* | Container logs |

### Ports & System
| Method | Endpoint | Auth required | What it does |
|--------|----------|:---:|-------------|
| `PUT` | `/settings/analytics` | Admin | Turn usage data on or off: `{ "enabled": false }` |
| `GET` | `/ports/check` | Yes | Ports in use |
| `GET` | `/ports/available` | Yes | Find open port |
| `GET` | `/health` | No | Health check |

*\* When `AUTH_ENABLED=true` (the default). All endpoints open if auth is disabled.*

---

## Error Format

All errors return consistent JSON:

```json
{
  "error": "What went wrong",
  "details": "More specific information"
}
```

Common codes: `400` bad request, `401` not authenticated, `403` not authorized, `404` not found, `500` server error.
