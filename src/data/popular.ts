// The apps most people come for, shown first when the dashboard opens. The same twelve
// lead the public App Store on homelabarr.com, and every one is installed for real by
// .github/workflows/featured-installs.yml. The catalog's own names and descriptions for
// these are written for machines ("Homeassistant"), so each gets its proper name here.
// darkIcon: the logo is drawn in black, so its tile stays light in dark mode.
export const POPULAR: Record<string, { name: string; description: string; darkIcon?: boolean }> = {
  plex: { name: 'Plex', description: 'Organize and stream your media collection.' },
  jellyfin: { name: 'Jellyfin', description: 'Stream your own movies, shows, and music.' },
  homeassistant: { name: 'Home Assistant', description: 'Connect devices and automate your home.' },
  nextcloud: { name: 'Nextcloud', description: 'Keep files, calendars, and contacts in sync.' },
  sonarr: { name: 'Sonarr', description: 'Organize and track your TV series.', darkIcon: true },
  radarr: { name: 'Radarr', description: 'Manage your movie library.', darkIcon: true },
  pihole: { name: 'Pi-hole', description: 'Block ads across your home network.' },
  ollama: { name: 'Ollama', description: 'Run language models on your own hardware.', darkIcon: true },
  immich: { name: 'Immich', description: 'Back up and browse photos from your phone.' },
  vaultwarden: { name: 'Vaultwarden', description: 'Host a Bitwarden-compatible password vault.', darkIcon: true },
  prowlarr: { name: 'Prowlarr', description: 'Manage indexers for your media tools.' },
  syncthing: { name: 'Syncthing', description: 'Sync folders directly between your devices.' },
};

/** The popular apps this catalog has, in the order above. */
export function popularApps<T extends { id: string }>(apps: T[]): T[] {
  const byId = new Map(apps.map(app => [app.id, app]));
  return Object.keys(POPULAR).flatMap(id => byId.get(id) ?? []);
}
