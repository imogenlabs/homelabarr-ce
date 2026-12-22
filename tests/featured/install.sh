#!/usr/bin/env bash
# Installs one catalog app the way the Deploy dialog does (Standard mode, required
# fields only) on a machine set up from the README, then reports what a person would get.
# Usage: install.sh APP_ID CONTAINER_PORT [config-json]; HOST_IP in the config becomes this machine's address.
# PAGE is the path of the app's web page when that is not /
set -uo pipefail
app=$1; inner=$2; config=${3:-'{}'}
base=http://localhost:8084/api; jar=$(mktemp)

jq -n --rawfile p secrets/default_admin_password '{username:"admin",password:($p|rtrimstr("\n"))}' |
  curl -fsS -o /dev/null -c "$jar" -H 'Content-Type: application/json' --data-binary @- $base/auth/login || { echo "login failed"; exit 2; }
csrf=$(awk '$6 == "hl_csrf" {print $7}' "$jar")
api() { curl -sS -b "$jar" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" "$@"; }

# The app's own web page, asked the way another computer would: at this machine's address.
ip=$(hostname -I | awk '{print $1}')
config=${config//HOST_IP/$ip}
answer() {
  local port=$inner code
  if [[ $(docker inspect -f '{{.HostConfig.NetworkMode}}' "$app" 2>/dev/null) != host ]]; then
    port=$(docker inspect -f "{{range (index .NetworkSettings.Ports \"$inner/tcp\")}}{{.HostPort}} {{end}}" "$app" 2>/dev/null | awk '{print $1}')
  fi
  [[ -z $port ]] && { echo "no port open"; return 1; }
  code=$(curl -sS -o /dev/null -m 5 -w '%{http_code}' "http://$ip:$port${PAGE:-/}" 2>/dev/null)
  echo "port $port${PAGE:-/} answers $code"
  [[ $code =~ ^[23][0-9][0-9]$ ]]
}

attempt() {
  local reply id state=absent page="" restarts deadline
  reply=$(jq -n --arg a "$app" --argjson c "$config" '{appId:$a,config:$c,mode:{type:"standard"}}' |
    api -H 'Content-Type: application/json' --data-binary @- -w '\n%{http_code}' $base/deploy)
  if [[ $(tail -1 <<<"$reply") != 200 ]]; then
    echo "RESULT|$app|deploy refused|$(head -1 <<<"$reply" | jq -r '.details // .error')"; return 1
  fi
  id=$(head -1 <<<"$reply" | jq -r .deploymentId)
  deadline=$((SECONDS + 420))
  while (( SECONDS < deadline )); do
    page=$(answer) && break
    api $base/deployments/"$id"/status | grep -qiE '"(status|state)": ?"(failed|error)"' && break
    sleep 5
  done
  # Ask again after a while: an app that answers once and then crashes does not work.
  restarts=$(docker inspect -f '{{.RestartCount}}' "$app" 2>/dev/null)
  sleep 25
  state=$(docker inspect -f '{{.State.Status}} restarts={{.RestartCount}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$app" 2>/dev/null || echo absent)
  if page=$(answer) && [[ $state == running* && $state != *unhealthy && $state == *"restarts=$restarts "* ]]; then
    echo "RESULT|$app|OPENS|$page|$state"; return 0
  fi
  echo "RESULT|$app|DOES NOT OPEN|$page|$state, restarts before the wait: $restarts"; return 1
}

if attempt; then
  # Media apps run as user 1000. With the folder made the README way they must be able to save.
  if [[ $(docker inspect -f '{{range .Mounts}}{{.Source}} {{end}}' "$app") == */mnt/data* ]]; then
    if docker exec -u 1000 "$app" test -w /data; then
      echo "RESULT|$app|can save to /mnt/data"
    else
      echo "RESULT|$app|cannot save to /mnt/data, owned by $(stat -c %U:%G /mnt/data)"
      [[ ${FOLDER:-} == true ]] && exit 1
    fi
  fi
  exit 0
fi
echo "::group::why"
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}'
docker logs --tail=40 "$app" 2>&1
docker logs --tail=60 homelabarr-backend 2>&1 | grep -iE "$app|error|failed" | cut -c1-900 | tail -25
echo "::endgroup::"
exit 1
