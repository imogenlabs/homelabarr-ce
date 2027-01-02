#!/bin/bash
# HomelabARR CE one-line installer. Run it again at any time to update.
#
#   curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo bash
#
# It asks nothing. To use another port, or the https:// address of your own proxy:
#   curl ... | sudo FRONTEND_PORT=8085 bash
#   curl ... | sudo CORS_ORIGIN=https://homelabarr.example.com bash

set -euo pipefail

REPO="https://github.com/imogenlabs/homelabarr-ce.git"
INSTALL_DIR="/opt/homelabarr"
# The homelabarr package (packaging/homelabarr) uses the steps below too, with its own places.
SCRIPTS=scripts
compose() { docker compose -f homelabarr.yml "$@"; }

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nHomelabARR was not installed: %s\n' "$*" >&2; exit 1; }

install_packages() {
  if command -v apt-get >/dev/null; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
  elif command -v dnf >/dev/null; then
    dnf install -y -q "$@" >/dev/null
  else
    fail "please install these first, then run this again: $*"
  fi
}

# Download services have bad minutes. Wait and try again before giving up.
download() {
  local wait
  for wait in 10 30 60; do
    compose pull -q && return
    step "The download was interrupted. Trying again in $wait seconds"
    sleep "$wait"
  done
  compose pull -q ||
    fail "the download kept failing. The message above says why. Nothing is broken: run the same command again in a few minutes."
}

# The setting in homelabarr.yml that says where a secret file is.
secret_setting() {
  case $1 in
    jwt_key_current) echo JWT_SECRET_FILE ;;
    *) echo "${1^^}_FILE" ;;
  esac
}

# HomelabARR's own data as it was before this update, in case the new version is not for you.
# Only when the version really changes, with the backend stopped, and only the newest three.
save_data() {
  local old new file stale
  # No container, but data from before: someone ran "docker compose down". Save that too.
  old=$(docker inspect -f '{{.Image}}' homelabarr-backend 2>/dev/null) || old=none
  [[ $old != none ]] || docker volume inspect homelabarr-data >/dev/null 2>&1 || return 0
  new=$(docker image inspect -f '{{.Id}}' "$(compose config --images | grep homelabarr-backend)")
  [[ $old != "$new" ]] || return 0
  step "Saving a copy of your HomelabARR data"
  install -d -m 700 backups
  file=backups/before-update-$(date +%Y%m%d-%H%M%S).tar.gz
  # Whatever ends this script before the new version starts, the old one runs again.
  trap 'exit 1' INT TERM HUP
  trap 'rm -f "$INSTALL_DIR"/backups/unfinished.tar.gz; docker start homelabarr-backend >/dev/null 2>&1 || true' EXIT
  [[ $old == none ]] || docker stop homelabarr-backend >/dev/null
  (umask 077 && docker run --rm --user 0 --network none --entrypoint tar -v homelabarr-data:/from/homelabarr-data:ro \
      -v homelabarr-config:/from/homelabarr-config:ro -v homelabarr-activity:/from/homelabarr-activity:ro "$new" -czf - -C /from . >backups/unfinished.tar.gz) ||
    fail "a copy of your data could not be saved, so nothing was updated. The message above says why."
  mv backups/unfinished.tar.gz "$file"
  for stale in $(printf '%s\n' backups/before-update-*.tar.gz | sort -r | tail -n +4); do rm -f "$stale"; done
  echo "Saved to $INSTALL_DIR/$file"
}

# Put the files at the newest release, on the branch they are already on. The images they
# start are released ones too, so the two belong together.
use_newest_release() {
  local tag as_owner=(runuser -u "$1" -- git -C "$INSTALL_DIR" -c core.fileMode=false)
  "${as_owner[@]}" fetch -q --tags origin main || fail "GitHub could not be reached. Nothing was changed. Run the same command again in a few minutes."
  # A shallow copy does not know its own past, and would look like it had changes.
  if [[ $("${as_owner[@]}" rev-parse --is-shallow-repository) == true ]]; then "${as_owner[@]}" fetch -q --unshallow origin; fi
  "${as_owner[@]}" merge-base --is-ancestor HEAD FETCH_HEAD || return 1
  tag=$("${as_owner[@]}" tag -l 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sed -n 1p) || true
  "${as_owner[@]}" checkout -q -B main "${tag:-FETCH_HEAD}"
}

# Settings, keys and folders, for the owner of the folder this runs in. Leaves the address,
# port, host and password file for the next steps.
set_up() {
  local owner=$1 tool
  step "Setting up"
  # runuser keeps the secrets with the same owner as the folder.
  runuser -u "$owner" -- bash "$SCRIPTS/init-secrets.sh" >/dev/null
  # Media apps save here as user 1000. A folder that is already there is left alone.
  [[ -d /mnt/data ]] || install -d -o 1000 -g 1000 /mnt/data

  if [[ ! -f .env ]]; then
    local origin=${CORS_ORIGIN:-} ip running zone name file
    port=${FRONTEND_PORT:-}
    # Installed by hand earlier, with exported settings? Keep the address and port it runs at now,
    # including a port that is open to this machine only.
    running=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' homelabarr-backend 2>/dev/null || true)
    origin=${origin:-$(sed -n 's/^CORS_ORIGIN=//p' <<<"$running")}
    port=${port:-$(docker inspect -f '{{range (index .HostConfig.PortBindings "8080/tcp")}}{{if and .HostIp (ne .HostIp "0.0.0.0")}}{{.HostIp}}:{{end}}{{.HostPort}}{{end}}' homelabarr-frontend 2>/dev/null || true)}
    port=${port:-8084}
    if [[ -z $origin ]]; then
      ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
      ip=${ip:-$(hostname -I | awk '{print $1}')}
      origin=http://$ip:${port##*:}
    fi
    zone=$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || true)
    {
      echo "# The address you open the dashboard at. It must match exactly."
      echo "CORS_ORIGIN=$origin"
      echo "FRONTEND_PORT=$port"
      echo "# The timezone your apps use"
      echo "TZ=${zone:-UTC}"
      # Browsers drop the sign-in cookie on a plain http:// address without this.
      if [[ $origin == http://* ]]; then echo "ALLOW_PLAIN_HTTP=true"; fi
      # Secret files kept somewhere else stay where they are. Without its own key the database is lost.
      while read -r name file; do
        [[ -z $name || $file == "$INSTALL_DIR/secrets/$name" ]] || echo "$(secret_setting "$name")=$file"
      done < <(docker inspect -f '{{range .Mounts}}{{println .Destination .Source}}{{end}}' homelabarr-backend 2>/dev/null | sed -n 's#^/run/secrets/##p' || true)
    } >.env
    chown "$owner": .env
  fi
  # Settings come from .env alone: what this shell happens to export must not differ from the next start.
  unset CORS_ORIGIN FRONTEND_PORT ALLOW_PLAIN_HTTP TZ HOMELABARR_VERSION
  # Ask Compose what they come to. It accepts quotes and comments in .env.
  local settings
  settings=$(compose config) || fail "$INSTALL_DIR/.env has a problem. The message above says which."
  address=$(sed -n 's/^ *CORS_ORIGIN: *//p' <<<"$settings" | tr -d "\"'")
  port=$(sed -n 's/^ *published: *//p' <<<"$settings" | tr -d "\"'")
  host=$(sed -n 's/^ *host_ip: *//p' <<<"$settings" | tr -d "\"'")
  [[ -n $host && $host != 0.0.0.0 ]] || host=127.0.0.1
  password=$(sed -n '/^secrets:/,$p' <<<"$settings" | sed -n '/^  default_admin_password:/,/^  [a-z]/s/^ *file: *//p')

  if [[ -z $(docker ps -q --filter name=homelabarr-frontend) ]] && (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; then
    fail "port $port is already used by something else. Change FRONTEND_PORT and CORS_ORIGIN in $INSTALL_DIR/.env and run this again."
  fi

  bash "$SCRIPTS/install-apparmor.sh" >/dev/null
  # This script comes from main, the files from the newest release, which may not have this one yet.
  [[ ! -f $SCRIPTS/install-selinux.sh ]] || bash "$SCRIPTS/install-selinux.sh"
  # Earlier versions installed a terminal menu that is gone. Only our own file is removed.
  for tool in /usr/local/bin/homelabarr-cli /usr/bin/homelabarr-cli; do
    if [[ -f $tool ]] && head -n 5 "$tool" | grep -q 'HomelabARR CLI'; then rm -f "$tool"; fi
  done
}

launch() {
  step "Starting HomelabARR (the first download takes a minute or two)"
  download
  save_data
  compose up -d --quiet-pull
  trap - EXIT INT TERM HUP

  local deadline=$((SECONDS + 180))
  until curl -fsS -m 5 -o /dev/null "http://$host:$port/" 2>/dev/null &&
    [[ $(docker inspect -f '{{.State.Health.Status}}' homelabarr-backend 2>/dev/null) == healthy ]]; do
    if ((SECONDS > deadline)); then
      compose ps >&2
      docker logs --tail 20 homelabarr-backend >&2 || true
      fail "it was downloaded but did not start. The messages above say why. Help: https://discord.gg/Pc7mXX786x"
    fi
    sleep 3
  done
}

say_hello() {
  cat <<EOF

HomelabARR is running.

  Open:      $address
  Username:  admin
  Password:  $(cat "$password")

That is the first password. Change it after you sign in: select your username at the top right.
If you changed it already, keep using yours.
Settings are in $INSTALL_DIR/.env. To update, run the same command again.
EOF
}

# Everything runs from main, called on the last line, so a download that is cut short does nothing.
main() {
  [[ $EUID -eq 0 ]] || fail "it needs administrator rights. Put sudo before bash and run it again."
  [[ $(uname -s) == Linux ]] || fail "it needs a Linux machine."
  if [[ -x /usr/bin/homelabarr && -d /usr/share/homelabarr ]]; then
    fail "it is already here as a package of your system, which also updates it. See: sudo homelabarr status"
  fi
  if [[ ! -e $INSTALL_DIR && -d /var/lib/homelabarr/secrets ]]; then
    fail "the accounts and keys of an earlier install are in /var/lib/homelabarr. Install the homelabarr package again to keep using them."
  fi

  local missing=() tool
  for tool in git curl openssl; do command -v "$tool" >/dev/null || missing+=("$tool"); done
  command -v setfacl >/dev/null || missing+=(acl)
  if ((${#missing[@]})); then
    step "Installing ${missing[*]}"
    install_packages "${missing[@]}"
  fi

  if ! command -v docker >/dev/null; then
    step "Installing Docker (a few minutes)"
    local log; log=$(mktemp)
    curl -fsSL https://get.docker.com -o "$log.sh"
    sh "$log.sh" >"$log" 2>&1 || { tail -n 20 "$log" >&2; fail "Docker could not be installed. Its message is above."; }
    rm -f "$log" "$log.sh"
  fi
  docker compose version >/dev/null 2>&1 || fail "Docker is here but Docker Compose v2 is not. See https://docs.docker.com/compose/install/linux/"
  docker info >/dev/null 2>&1 || systemctl enable --now docker >/dev/null 2>&1 || true
  docker info >/dev/null 2>&1 || fail "Docker is installed but not running. Start it with: sudo systemctl start docker"

  # The folder belongs to the person who ran sudo, so they can update it and add their own apps.
  local owner=${SUDO_USER:-root}
  if [[ -d $INSTALL_DIR/.git ]]; then
    step "Updating $INSTALL_DIR"
    owner=$(stat -c %U "$INSTALL_DIR")
    # fileMode: earlier versions of this script marked files executable, which git counts as a change.
    use_newest_release "$owner" ||
      fail "$INSTALL_DIR has changes of your own that the update would touch. Nothing was changed."
  elif [[ -e $INSTALL_DIR ]]; then
    fail "$INSTALL_DIR already exists and is not a HomelabARR download. Move it away and run this again."
  else
    step "Downloading HomelabARR to $INSTALL_DIR"
    git clone -q "$REPO" "$INSTALL_DIR"
    chown -R "$owner": "$INSTALL_DIR"
    use_newest_release "$owner" || fail "the newest release could not be opened in $INSTALL_DIR."
  fi
  cd "$INSTALL_DIR"

  set_up "$owner"
  launch
  say_hello
}

[[ -n ${HOMELABARR_LIBRARY:-} ]] || main "$@"
