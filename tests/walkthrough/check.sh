#!/usr/bin/env bash
# What a customer has after following the instructions: the dashboard opens at this machine's
# address, the printed password signs in and stays signed in, and an app can be deployed and opened.
# Usage: check.sh [--no-deploy]     HOMELABARR_DIR=... for an install that is not in /opt/homelabarr
set -uo pipefail
home=${HOMELABARR_DIR:-/opt/homelabarr}
ip=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
port=$(sudo docker inspect -f '{{range (index .HostConfig.PortBindings "8080/tcp")}}{{.HostPort}}{{end}}' homelabarr-frontend); base=http://$ip:${port:-8084}
bad() { echo "CHECK FAILED: $*"; sudo docker ps -a; sudo docker logs --tail 30 homelabarr-backend 2>&1
  echo "blocked by AppArmor:"; sudo journalctl -k --no-pager | grep 'apparmor="DENIED"' | grep -oE '(profile|name|requested_mask)="[^"]*"' | paste - - - | sort | uniq -c | sort -rn | head -20; exit 1; }

for _ in $(seq 60); do curl -fsS -m 5 -o /dev/null "$base/" 2>/dev/null && break; sleep 3; done
curl -fsS -m 5 "$base/" | grep -qi homelabarr || bad "the dashboard does not open at $base"
echo "ok: the dashboard opens at $base"

password=$(sudo cat "$home/secrets/default_admin_password")
jar=$(mktemp)
for _ in $(seq 20); do
  code=$(printf '{"username":"admin","password":"%s"}' "$password" | curl -s -o /dev/null -w '%{http_code}' -c "$jar" \
    -H "Origin: $base" -H 'Content-Type: application/json' --data-binary @- "$base/api/auth/login")
  [[ $code == 200 ]] && break; sleep 3
done
[[ $code == 200 ]] || bad "signing in answers $code"
grep -i 'hl_session' "$jar" | awk '{exit $4 == "TRUE"}' || bad "the sign-in cookie is https-only, so a browser on $base would drop it"
[[ $(curl -s -o /dev/null -w '%{http_code}' -b "$jar" "$base/api/auth/me") == 200 ]] || bad "the sign-in does not last"
echo "ok: the printed password signs in, and stays signed in"
curl -s -b "$jar" "$base/api/applications" | grep -q '"id":"jellyfin"' || bad "the app catalog is empty"
echo "ok: the app catalog loads"

[[ ${1:-} == --no-deploy ]] && exit 0
csrf=$(awk '$6 == "hl_csrf" {print $7}' "$jar")
curl -s -o /tmp/deploy.json -b "$jar" -H "Origin: $base" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" \
  -H 'Content-Type: application/json' --data '{"appId":"jellyfin","config":{},"mode":{"type":"standard"}}' "$base/api/deploy"
for _ in $(seq 60); do
  code=$(curl -s -L -o /dev/null -m 5 -w '%{http_code}' "http://$ip:8096/")
  [[ $code == 200 ]] && break; sleep 5
done
[[ $code == 200 ]] || { cat /tmp/deploy.json; bad "Jellyfin was deployed but does not open (answers $code)"; }
echo "ok: Jellyfin was deployed and opens at http://$ip:8096"

# An app of the customer's own, added the way the dashboard guide says.
python3 - <<'PY'
import re
page = open('wiki/docs/guides/web-dashboard.md').read()
app = re.search(r'^```yaml\n# (\S+)\n(.*?)^```', page, re.M | re.S)
open('my-app.path', 'w').write(app.group(1))
open('my-app.yml', 'w').write(app.group(2).replace('my-image:latest', 'corentinth/it-tools:latest').replace('9000:9000', '9000:80'))
PY
path=$(cat my-app.path)
if [[ $home == /opt/homelabarr ]]; then cp my-app.yml "$path"; else sudo cp my-app.yml "${path/#\/opt\/homelabarr/$home}"; fi || bad "an ordinary user cannot add their own app"
sudo docker restart homelabarr-backend >/dev/null
for _ in $(seq 30); do curl -s -b "$jar" "$base/api/applications" | grep -q '"id":"myapps-my-app"' && break; sleep 3; done
curl -s -b "$jar" "$base/api/applications" | grep -q '"id":"myapps-my-app"' || bad "an app in apps/myapps does not show up"
curl -s -o /tmp/deploy.json -b "$jar" -H "Origin: $base" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" \
  -H 'Content-Type: application/json' --data '{"appId":"myapps-my-app","config":{},"mode":{"type":"standard"}}' "$base/api/deploy"
for _ in $(seq 40); do code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://$ip:9000/"); [[ $code == 200 ]] && break; sleep 3; done
[[ $code == 200 ]] || { cat /tmp/deploy.json; bad "the customer's own app does not open (answers $code)"; }
echo "ok: an app of your own shows up, deploys and opens"
