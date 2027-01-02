# HomelabARR

**Your homelab, one App Store.** Find an app, click Deploy, and it runs on your own server. Plex, Jellyfin, Home Assistant, Sonarr, Radarr, Immich, Nextcloud and thousands more.

Free and open source (MIT).

**[Try the live demo](https://demo.homelabarr.com)** · [Website](https://homelabarr.com) · [Docs](https://wiki.homelabarr.com) · [Source](https://github.com/imogenlabs/homelabarr-ce)

## Install

On Ubuntu, Debian or Fedora, run:

```bash
curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
```

It installs Docker if you don't have it, starts HomelabARR, and prints the address to open and your first password. To update later, run the same command again.

Want to do each step yourself? Follow the [install guide](https://wiki.homelabarr.com/guides/quick-start/).

## What this image is

This is the server behind the dashboard. It reads the app catalog, deploys and manages your apps, and handles sign-in. It needs [homelabarr-frontend](https://hub.docker.com/r/smashingtags/homelabarr-frontend), the dashboard you open in your browser. The installer sets up both.

It never touches Docker directly: it goes through a proxy that allows listing, starting, stopping and reading logs, and refuses running commands inside your containers.

- Runs on 64-bit Intel, AMD and ARM.
- The same images are on GitHub: `ghcr.io/imogenlabs/homelabarr-backend`.

## Good to know

- **Usage data:** HomelabARR sends anonymous usage data unless you turn it off in Settings or set `ANALYTICS=off`. [See exactly what is sent](https://github.com/imogenlabs/homelabarr-ce/blob/main/PRIVACY.md).
- **License:** the code is MIT. The app catalog inside is Apache-2.0, and its [NOTICE](https://github.com/imogenlabs/eightly-templates/blob/main/NOTICE) credits the people whose work it lists. Both licenses are in the image.
- **Security:** [how to report a problem](https://github.com/imogenlabs/homelabarr-ce/blob/main/SECURITY.md).
- **Choosing between systems?** [Compare HomelabARR with CasaOS, Umbrel and Unraid](https://homelabarr.com/compare).
- **Help:** [Discord](https://discord.gg/Pc7mXX786x) or [r/homelabarr](https://www.reddit.com/r/homelabarr/).

Made by [Imogen Labs](https://imogenlabs.ai).
