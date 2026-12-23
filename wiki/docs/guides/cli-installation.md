# Command-Line Install

One command installs HomelabARR on Ubuntu, Debian or Fedora. It works over SSH and asks nothing, so you can use it in your own scripts too.

```bash
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
```

You can [review the script](https://github.com/imogenlabs/homelabarr-ce/blob/main/install-remote.sh) first. When it finishes, it prints the address to open, the username, and the first password. The [Quick Start](quick-start.md) lists what it does and how to choose another port or an HTTPS address.

---

## Useful Commands

Run these on your server:

| To do this | Run |
|---|---|
| Update HomelabARR | the install command above, again |
| See what is running | `sudo docker ps` |
| Read HomelabARR's log | `sudo docker logs homelabarr-backend` |
| Show the first password again | `sudo cat /opt/homelabarr/secrets/default_admin_password` |
| Apply a change to `/opt/homelabarr/.env` | `cd /opt/homelabarr && sudo docker compose -f homelabarr.yml up -d` |
| Stop HomelabARR (your apps keep running) | `cd /opt/homelabarr && sudo docker compose -f homelabarr.yml stop` |

Containers you start yourself with Docker show up in the dashboard's **Deployed Apps** tab, next to the ones it deployed.

To deploy apps from a script, use the [API](api-reference.md).
