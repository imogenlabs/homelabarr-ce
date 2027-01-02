#!/usr/bin/env bash
# The life of the package on a fresh machine: install, update, an update that does not work,
# back to an older version, remove, install again. The accounts have to survive all of it.
# Usage: life.sh fresh|adopt      with the packages in ~/pkg: 2.9.0, 2.10.0 and 9.9.9 (broken)
set -euo pipefail
way=$1
if command -v apt-get >/dev/null; then
  put() { sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q --allow-downgrades "$(ls "$PWD"/pkg/homelabarr_"$1"-*.deb)"; }
  away() { sudo DEBIAN_FRONTEND=noninteractive apt-get purge -y -q --autoremove homelabarr; }
elif command -v zypper >/dev/null; then
  put() { sudo zypper -n install --allow-unsigned-rpm --oldpackage "$(ls pkg/homelabarr-"$1"-*.rpm)"; }
  away() { sudo zypper -n remove --clean-deps homelabarr; }
else
  put() {
    local file; file=$(ls "$PWD"/pkg/homelabarr-"$1"-*.rpm)
    if rpm -q homelabarr >/dev/null && [[ $(printf '%s\n' "$(rpm -q --qf '%{VERSION}' homelabarr)" "$1" | sort -V | tail -n 1) != "$1" ]]; then sudo dnf downgrade -y -q "$file"; else sudo dnf install -y -q "$file"; fi
  }
  away() { sudo dnf remove -y -q homelabarr; }
fi
bad() { echo "CHECK FAILED: $*"; sudo homelabarr status || true; sudo journalctl -u homelabarr -n 60 -o cat --no-pager; sudo journalctl -u docker -n 30 -o cat --no-pager; uname -r; rpm -q kernel-core kernel-modules-extra kernel-modules-extra-matched 2>/dev/null || true; sudo docker ps -a; sudo docker logs --tail 20 homelabarr-backend 2>&1 || true
  sudo cat /var/log/audit/audit.log 2>/dev/null | grep 'avc: *denied' | tail -5; exit 1; }
runs() { sudo docker inspect -f '{{.Config.Image}} {{.State.Health.Status}}' homelabarr-backend 2>/dev/null || true; }
wait_for() {
  for _ in $(seq 150); do
    [[ $(runs) == *":$1 healthy" && $(systemctl show -p ActiveState --value homelabarr) != activating ]] && { echo "ok: $1 runs"; break; }
    ! sudo journalctl -u homelabarr -o cat --no-pager | grep -q 'Scheduled restart job' || bad "$1 did not start the first time"
    sleep 4
  done
  [[ $(runs) == *":$1 healthy" ]] || bad "$1 does not run"
}
check() { HOMELABARR_DIR=$dir bash tests/walkthrough/check.sh "$@"; }
keys() { sudo sh -c "cat $dir/secrets/* $dir/.env" | sha256sum; }

if [[ $way == adopt ]]; then
  dir=/opt/homelabarr
  curl -fsSL https://raw.githubusercontent.com/imogenlabs/homelabarr-ce/main/install-remote.sh | sudo FRONTEND_PORT=8085 bash >/dev/null
  echo "ok: installed with the one-line install first"
  echo 'HOMELABARR_VERSION=2.9.0' >>"$dir/.env"
  before=$(keys)
  put 2.10.0
  wait_for 2.10.0
  git -C "$dir" diff --quiet || bad "the package changed files in $dir"
  if curl -fsSL file:///"$PWD"/install-remote.sh | sudo bash >one.log 2>&1; then bad "the one-line install ran on top of the package"; fi
  grep -q 'package of your system' one.log || { cat one.log; bad "the one-line install does not say why it stopped"; }
  echo "ok: the one-line install leaves the package alone, and says so"
else
  dir=/var/lib/homelabarr
  put 2.9.0
  sudo homelabarr status
  wait_for 2.9.0
  check --no-deploy
  before=$(keys)
  put 2.10.0
  wait_for 2.10.0
fi
[[ $(keys) == "$before" ]] || bad "the keys or settings changed"
check
sudo homelabarr status
sudo ls "$dir/backups" | grep -q before-update || [[ $way == adopt ]] || bad "no copy was saved before the update"
systemctl is-enabled --quiet homelabarr || bad "the update switched the service off"

echo "== an update that does not work =="
sudo docker pull -q alpine:3.22 >/dev/null
for part in frontend backend; do sudo docker tag alpine:3.22 "ghcr.io/imogenlabs/homelabarr-$part:9.9.9"; done
good=$(sudo docker image inspect -f '{{.Id}}' ghcr.io/imogenlabs/homelabarr-backend:2.10.0)
put 9.9.9
for _ in $(seq 90); do sudo test -f "$dir/backups/failed" && break; sleep 4; done
sudo test -f "$dir/backups/failed" || bad "it did not notice that the update does not work"
for _ in $(seq 40); do [[ $(sudo docker inspect -f '{{.Image}} {{.State.Health.Status}}' homelabarr-backend) == "$good healthy" ]] && break; sleep 3; done
[[ $(sudo docker inspect -f '{{.Image}}' homelabarr-backend) == "$good" ]] || bad "the version before it is not back"
check --no-deploy
sudo systemctl restart homelabarr
[[ $(sudo docker inspect -f '{{.Image}}' homelabarr-backend) == "$good" ]] || bad "a restart tried the broken version again"
echo "ok: the version before it runs again, with the same accounts"
[[ $(sudo journalctl -u homelabarr -o cat --no-pager | grep -c "did not start. Going back") == 1 ]] || bad "it tried the broken version more than once"
sudo journalctl --rotate -q; sudo journalctl --vacuum-time=1s -q

echo "== back to an older version =="
put 2.9.0
wait_for 2.9.0
check --no-deploy

echo "== remove, and install again =="
away
command -v docker >/dev/null || bad "removing it took Docker away"
[[ -z $(sudo docker ps -q --filter name=homelabarr-) ]] || bad "it still runs after removing it"
[[ -n $(sudo docker ps -q --filter name=jellyfin) ]] || bad "removing it stopped someone's app"
[[ $(keys) == "$before" ]] || bad "removing it touched the keys or settings"
put 2.10.0
wait_for 2.10.0
check --no-deploy
echo "ok: everything is still there"
