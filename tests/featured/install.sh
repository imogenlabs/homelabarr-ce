#!/usr/bin/env bash
# Installs one catalog app the way the Deploy dialog does (Standard mode, required
# fields only) on a machine set up from the README, then reports what a person would get.
# Usage: install.sh APP_ID FALLBACK_PORT [config-json]
set -uo pipefail
app=$1; inner=$2; config=${3:-'{}'}
base=http://localhost:8084/api; jar=$(mktemp)
listening() { sudo ss -Hltn | awk '{print $4}' | sed 's/.*://' | sort -un; }

jq -n --rawfile p secrets/default_admin_password '{username:"admin",password:($p|rtrimstr("\n"))}' |
  curl -fsS -o /dev/null -c "$jar" -H 'Content-Type: application/json' --data-binary @- $base/auth/login || { echo "login failed"; exit 2; }
csrf=$(awk '$6 == "hl_csrf" {print $7}' "$jar")
api() { curl -sS -b "$jar" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" "$@"; }

attempt() { # label
  local label=$1 before reply id state=absent answers="" port code deadline
  before=$(listening)
  reply=$(jq -n --arg a "$app" --argjson c "$config" '{appId:$a,config:$c,mode:{type:"standard"}}' |
    api -H 'Content-Type: application/json' --data-binary @- -w '\n%{http_code}' $base/deploy)
  echo "deploy reply: $reply"
  if [[ $(tail -1 <<<"$reply") != 200 ]]; then
    echo "RESULT|$app|$label|deploy refused|$(head -1 <<<"$reply" | jq -r '.details // .error')"; return 1
  fi
  id=$(head -1 <<<"$reply" | jq -r .deploymentId)
  deadline=$((SECONDS + 420))
  while (( SECONDS < deadline )); do
    state=$(docker inspect -f '{{.State.Status}}' "$app" 2>/dev/null || echo absent)
    if [[ $state == running ]]; then
      answers=""
      for port in $(comm -13 <(sort <<<"$before") <(listening | sort)); do
        code=$(curl -ksS -o /dev/null -m 5 -w '%{http_code}' "http://localhost:$port/" 2>/dev/null)
        [[ $code == 000 ]] && code=$(curl -ksS -o /dev/null -m 5 -w '%{http_code}' "https://localhost:$port/" 2>/dev/null)
        answers+="$port=$code "
      done
      # Any real HTTP status below 500 is a page a person can open.
      grep -qE '=[1-4][0-9][0-9]' <<<"$answers" && break
      # Up for 90s with nothing newly listening on the host: it will not appear later.
      [[ -z $answers && $(( $(date +%s) - $(date -d "$(docker inspect -f '{{.State.StartedAt}}' "$app")" +%s) )) -gt 90 ]] && break
    fi
    api $base/deployments/"$id"/status | grep -qiE '"(status|state)": ?"(failed|error)"' && break
    sleep 5
  done
  sleep 20
  state=$(docker inspect -f '{{.State.Status}} restarts={{.RestartCount}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$app" 2>/dev/null || echo absent)
  echo "deployment status: $(api $base/deployments/"$id"/status | head -c 1500)"
  local ip direct=n/a
  ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$app" 2>/dev/null | awk '{print $1}')
  [[ -n $ip ]] && direct=$(curl -ksS -o /dev/null -m 5 -w '%{http_code}' "http://$ip:$inner/" 2>/dev/null)
  local verdict="NOT REACHABLE"
  [[ $state == running* ]] && grep -qE '=[1-4][0-9][0-9]' <<<"$answers" && verdict="OPENS"
  [[ $state == absent* || $state == created* ]] && verdict="DID NOT START"
  echo "RESULT|$app|$label|$verdict|container: $state|host ports: ${answers:-none}|inside container network :$inner=$direct"
  [[ $verdict == OPENS ]]
}

if attempt "as shipped"; then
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
