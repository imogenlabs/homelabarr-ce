#!/usr/bin/env bash
# A customer who followed the instructions before the installer worked: settings exported in a
# terminal, no .env file, files marked executable, and a download that is some versions behind.
set -e
# Ubuntu's own Docker packages, which apt checks.
sudo apt-get update -qq
sudo apt-get install -y -qq docker.io docker-compose-v2 git acl >/dev/null
sudo git clone -q https://github.com/imogenlabs/homelabarr-ce.git /opt/homelabarr
sudo chown -R "$USER": /opt/homelabarr
cd /opt/homelabarr
git reset -q --hard HEAD~5
find . -name '*.sh' -exec chmod +x {} \;
bash scripts/init-secrets.sh
sudo install -d -o 1000 -g 1000 /mnt/data
# Some keep the database key outside the folder.
export SQLCIPHER_KEY_FILE=$HOME/sqlcipher_key
mv secrets/sqlcipher_key "$SQLCIPHER_KEY_FILE"
export CORS_ORIGIN=http://$(hostname -I | awk '{print $1}'):8085 ALLOW_PLAIN_HTTP=true FRONTEND_PORT=8085
sudo bash scripts/install-apparmor.sh
sudo -E docker compose -f homelabarr.yml up -d
# They also have the terminal menu of 2.9.0, a command of their own by the same name, and a Traefik.
git show v2.9.0:.installer/homelabber | sudo tee /usr/local/bin/homelabarr-cli >/dev/null
echo 'echo mine' | sudo tee /usr/bin/homelabarr-cli >/dev/null
sudo docker run -d -q --name traefik --restart unless-stopped traefik:v3.6 >/dev/null
traefik() { sudo docker inspect -f '{{.Id}} {{.State.StartedAt}} {{.State.Running}}' traefik; }
traefik_before=$(traefik)
cd && echo "== now the one-line install =="
bash -l update/1.sh
[[ ! -e /usr/local/bin/homelabarr-cli ]] || { echo "CHECK FAILED: the old terminal menu is still there"; exit 1; }
grep -q mine /usr/bin/homelabarr-cli || { echo "CHECK FAILED: it removed a command that is not ours"; exit 1; }
[[ $(traefik) == "$traefik_before" ]] || { echo "CHECK FAILED: it touched the Traefik that was running"; exit 1; }
echo "ok: the old menu is gone, and a running Traefik was left alone"
grep -qx "CORS_ORIGIN=$CORS_ORIGIN" /opt/homelabarr/.env || { echo "CHECK FAILED: it changed the address"; exit 1; }
grep -qx "FRONTEND_PORT=8085" /opt/homelabarr/.env || { echo "CHECK FAILED: it changed the port"; exit 1; }
grep -qx "SQLCIPHER_KEY_FILE=$SQLCIPHER_KEY_FILE" /opt/homelabarr/.env || { echo "CHECK FAILED: it lost the database key's place"; exit 1; }
[[ $(sudo docker port homelabarr-frontend 8080/tcp | head -n 1) == *:8085 ]] || { echo "CHECK FAILED: it runs on another port"; exit 1; }
echo "ok: it kept the address, the port and a key file kept elsewhere"
# A port that is open to this machine only must stay that way.
sudo rm /opt/homelabarr/.env
(cd /opt/homelabarr && sudo env FRONTEND_PORT=127.0.0.1:8085 CORS_ORIGIN="$CORS_ORIGIN" ALLOW_PLAIN_HTTP=true SQLCIPHER_KEY_FILE="$SQLCIPHER_KEY_FILE" docker compose -f homelabarr.yml up -d)
bash -l update/1.sh
[[ $(sudo docker port homelabarr-frontend 8080/tcp) == 127.0.0.1:8085 ]] || { echo "CHECK FAILED: it opened the dashboard to the network"; exit 1; }
echo "ok: a dashboard open to this machine only stays that way"
# Compose accepts quotes and comments in .env, so the installer must too.
sed -i 's/^FRONTEND_PORT=.*/FRONTEND_PORT="8085" # my port/' /opt/homelabarr/.env
bash -l update/1.sh
echo "ok: it updates with a quoted port in .env"

echo "== going back to an earlier version, as the FAQ says =="
base=http://127.0.0.1:8085; jar=$(mktemp)
image() { sudo docker inspect -f '{{.Image}}' homelabarr-backend; }
tagged() { sudo docker image inspect -f '{{.Id}}' "ghcr.io/imogenlabs/homelabarr-backend:$1"; }
users() {
  printf '{"username":"admin","password":"%s"}' "$(sudo cat /opt/homelabarr/secrets/default_admin_password)" |
    curl -fsS -o /dev/null --retry 30 --retry-delay 3 --retry-all-errors -c "$jar" -H "Origin: $CORS_ORIGIN" -H 'Content-Type: application/json' --data @- "$base/api/auth/login"
  curl -fsS -b "$jar" "$base/api/auth/users"
}
users >/dev/null
curl -fsS -o /dev/null -b "$jar" -H "Origin: $CORS_ORIGIN" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $(awk '$6 == "hl_csrf" {print $7}' "$jar")" \
  -H 'Content-Type: application/json' -d '{"username":"made-in-the-newer-one","email":"a@example.com","password":"a-strong-password","role":"user"}' "$base/api/auth/users"
# The release before the newest. v99 is what this test calls its own checkout.
back=$(git -C /opt/homelabarr tag -l 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | grep -v '^v99' | sed -n '2s/^v//p')
newest=$(image)
sed -i "s/2\.9\.0/$back/g" back/1.sh
bash -l back/1.sh
[[ $(image) == "$(tagged "$back")" && $(image) != "$newest" ]] || { echo "CHECK FAILED: it does not run $back"; exit 1; }
users | grep -q made-in-the-newer-one || { echo "CHECK FAILED: $back does not have the accounts of the newer version"; exit 1; }
echo "ok: it went back to $back, with the same accounts"
saved=$(sudo sh -c 'ls /opt/homelabarr/backups/before-update-*.tar.gz' | tail -n 1)
[[ $(sudo stat -c '%a %U' "$saved") == '600 root' ]] || { echo "CHECK FAILED: others can read the saved copy"; exit 1; }
sudo tar -tzf "$saved" | grep -q 'homelabarr-data/.*\.db$' || { echo "CHECK FAILED: the saved copy has no database"; sudo tar -tzf "$saved"; exit 1; }
echo "ok: it saved a copy of the data first"
sed -i '/^HOMELABARR_VERSION=/d' /opt/homelabarr/.env
bash -l update/1.sh
[[ $(image) == "$newest" ]] || { echo "CHECK FAILED: it did not return to the newest version"; exit 1; }
users | grep -q made-in-the-newer-one || { echo "CHECK FAILED: the accounts are gone"; exit 1; }
echo "ok: and forward again"
