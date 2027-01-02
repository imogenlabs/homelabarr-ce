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
    docker compose -f homelabarr.yml pull -q && return
    step "The download was interrupted. Trying again in $wait seconds"
    sleep "$wait"
  done
  docker compose -f homelabarr.yml pull -q ||
    fail "the download kept failing. The message above says why. Nothing is broken: run the same command again in a few minutes."
}

# The setting in homelabarr.yml that says where a secret file is.
secret_setting() {
  case $1 in
    jwt_key_current) echo JWT_SECRET_FILE ;;
    *) echo "${1^^}_FILE" ;;
  esac
}

# Everything runs from main, called on the last line, so a download that is cut short does nothing.
main() {
  [[ $EUID -eq 0 ]] || fail "it needs administrator rights. Put sudo before bash and run it again."
  [[ $(uname -s) == Linux ]] || fail "it needs a Linux machine."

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
    runuser -u "$owner" -- git -C "$INSTALL_DIR" -c core.fileMode=false pull -q --ff-only ||
      fail "$INSTALL_DIR has changes of your own that the update would touch. Nothing was changed."
  elif [[ -e $INSTALL_DIR ]]; then
    fail "$INSTALL_DIR already exists and is not a HomelabARR download. Move it away and run this again."
  else
    step "Downloading HomelabARR to $INSTALL_DIR"
    git clone -q "$REPO" "$INSTALL_DIR"
    chown -R "$owner": "$INSTALL_DIR"
  fi
  cd "$INSTALL_DIR"

  step "Setting up"
  # runuser keeps the secrets with the same owner as the folder.
  runuser -u "$owner" -- bash scripts/init-secrets.sh >/dev/null
  # Media apps save here as user 1000. A folder that is already there is left alone.
  [[ -d /mnt/data ]] || install -d -o 1000 -g 1000 /mnt/data

  if [[ ! -f .env ]]; then
    local port=${FRONTEND_PORT:-} origin=${CORS_ORIGIN:-} ip running zone name file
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
  unset CORS_ORIGIN FRONTEND_PORT ALLOW_PLAIN_HTTP TZ
  # Ask Compose what they come to. It accepts quotes and comments in .env.
  local address port host password settings
  settings=$(docker compose -f homelabarr.yml config) || fail "$INSTALL_DIR/.env has a problem. The message above says which."
  address=$(sed -n 's/^ *CORS_ORIGIN: *//p' <<<"$settings" | tr -d "\"'")
  port=$(sed -n 's/^ *published: *//p' <<<"$settings" | tr -d "\"'")
  host=$(sed -n 's/^ *host_ip: *//p' <<<"$settings" | tr -d "\"'")
  [[ -n $host && $host != 0.0.0.0 ]] || host=127.0.0.1
  password=$(sed -n '/^secrets:/,$p' <<<"$settings" | sed -n '/^  default_admin_password:/,/^  [a-z]/s/^ *file: *//p')

  if [[ -z $(docker ps -q --filter name=homelabarr-frontend) ]] && (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; then
    fail "port $port is already used by something else. Change FRONTEND_PORT and CORS_ORIGIN in $INSTALL_DIR/.env and run this again."
  fi

  bash scripts/install-apparmor.sh >/dev/null
  # Earlier versions installed a terminal menu that is gone. Only our own file is removed.
  for tool in /usr/local/bin/homelabarr-cli /usr/bin/homelabarr-cli; do
    if [[ -f $tool ]] && head -n 5 "$tool" | grep -q 'HomelabARR CLI'; then rm -f "$tool"; fi
  done

  step "Starting HomelabARR (the first download takes a minute or two)"
  download
  docker compose -f homelabarr.yml up -d --quiet-pull

  local deadline=$((SECONDS + 180))
  until curl -fsS -m 5 -o /dev/null "http://$host:$port/" 2>/dev/null &&
    [[ $(docker inspect -f '{{.State.Health.Status}}' homelabarr-backend 2>/dev/null) == healthy ]]; do
    if ((SECONDS > deadline)); then
      docker compose -f homelabarr.yml ps >&2
      docker logs --tail 20 homelabarr-backend >&2 || true
      fail "it was downloaded but did not start. The messages above say why. Help: https://discord.gg/Pc7mXX786x"
    fi
    sleep 3
  done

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

main "$@"
