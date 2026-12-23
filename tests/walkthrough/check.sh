#!/usr/bin/env bash
# What a customer has after following the instructions: the dashboard opens at this machine's
# address, the printed password signs in and stays signed in, and an app can be deployed and opened.
# Usage: check.sh [--no-deploy]
set -uo pipefail
ip=$(hostname -I | awk '{print $1}')
port=$(sudo docker inspect -f '{{range (index .HostConfig.PortBindings "8080/tcp")}}{{.HostPort}}{{end}}' homelabarr-frontend); base=http://$ip:${port:-8084}
bad() { echo "CHECK FAILED: $*"; sudo docker ps -a; sudo docker logs --tail 30 homelabarr-backend 2>&1
  echo "blocked by AppArmor:"; sudo journalctl -k --no-pager | grep 'apparmor="DENIED"' | grep -oE '(profile|name|requested_mask)="[^"]*"' | paste - - - | sort | uniq -c | sort -rn | head -20; exit 1; }

for _ in $(seq 60); do curl -fsS -m 5 -o /dev/null "$base/" 2>/dev/null && break; sleep 3; done
curl -fsS -m 5 "$base/" | grep -qi homelabarr || bad "the dashboard does not open at $base"
echo "ok: the dashboard opens at $base"

password=$(sudo cat /opt/homelabarr/secrets/default_admin_password)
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
