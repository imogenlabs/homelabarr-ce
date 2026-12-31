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
cd && echo "== now the one-line install =="
bash -l update/1.sh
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
