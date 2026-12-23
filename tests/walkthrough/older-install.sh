#!/usr/bin/env bash
# A customer who followed the instructions before the installer worked: settings exported in a
# terminal, no .env file, files marked executable, and a download that is some versions behind.
set -e
curl -fsSL https://get.docker.com | sudo sh >/dev/null 2>&1
sudo apt-get install -y -qq git acl >/dev/null
sudo git clone -q https://github.com/imogenlabs/homelabarr-ce.git /opt/homelabarr
sudo chown -R "$USER": /opt/homelabarr
cd /opt/homelabarr
git reset -q --hard HEAD~5
find . -name '*.sh' -exec chmod +x {} \;
bash scripts/init-secrets.sh
sudo install -d -o 1000 -g 1000 /mnt/data
export CORS_ORIGIN=http://$(hostname -I | awk '{print $1}'):8085 ALLOW_PLAIN_HTTP=true FRONTEND_PORT=8085
sudo bash scripts/install-apparmor.sh
sudo -E docker compose -f homelabarr.yml up -d
cd && echo "== now the one-line install =="
bash -l update/1.sh
grep -qx "CORS_ORIGIN=$CORS_ORIGIN" /opt/homelabarr/.env && echo "ok: it kept the address, port and all"
# Compose accepts quotes and comments in .env, so the installer must too.
sed -i 's/^FRONTEND_PORT=.*/FRONTEND_PORT="8085" # my port/' /opt/homelabarr/.env
bash -l update/1.sh
echo "ok: it updates with a quoted port in .env"
