# Old terminal setup

**To install HomelabARR, use the [one-line install](https://wiki.homelabarr.com/guides/quick-start/). You do not need anything in this folder.**

These scripts belong to the terminal menu HomelabARR had before the dashboard. They prepare a fresh Ubuntu or Debian server for that menu.

```bash
cd /opt/homelabarr/preinstall
sudo bash install.sh
```

It installs Docker, the older `docker-compose` command and a few system packages, then creates `/opt/appdata` and gives it and `/opt/homelabarr` to user 1000.

After it, `sudo bash install.sh` in `/opt/homelabarr` opens the menu. The menu sets up Traefik with Authelia, and can remove apps. New apps install from the dashboard. For backups, use the [steps in the wiki](https://wiki.homelabarr.com/guides/faq/#how-do-i-back-up-everything), not the menu.
