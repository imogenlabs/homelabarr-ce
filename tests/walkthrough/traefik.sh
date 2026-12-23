#!/usr/bin/env bash
# Follows the Traefik guide on a running install, then deploys an app in Traefik mode and opens it by
# name. The Cloudflare token is made up, so Traefik serves its own certificate instead of a real one.
# Usage: traefik.sh traefik-setup.md
set -uo pipefail
page=$(realpath "$1"); ip=$(hostname -I | awk '{print $1}'); base=http://$ip:8084; jar=$(mktemp)
bad() { echo "CHECK FAILED: $*"; sudo docker logs --tail 30 traefik 2>&1; exit 1; }

python3 - "$page" <<'P'
import re, sys
text = open(sys.argv[1]).read().replace('yourdomain.com', 'home.test')
login = re.search(r'^## Adding Authelia.*?(?=^## )', text, re.M | re.S).group(0)
open('authelia-steps.sh', 'w').write('set -e\n' + '\n'.join(re.findall(r'^```bash\n(.*?)^```', login, re.M | re.S)))
steps = re.search(r'^## Step 1.*?(?=^## Step 4)', text, re.M | re.S).group(0)
out = ['set -e']
for lang, body in re.findall(r'^```(bash|yaml)\n(.*?)^```', steps, re.M | re.S):
    out.append(body if lang == 'bash' else f"sudo tee traefik-compose.yml >/dev/null <<'YAML'\n{body}YAML")
open('traefik-steps.sh', 'w').write('\n'.join(out) + '\n')
P
bash -x traefik-steps.sh || bad "a step in the Traefik guide failed"
sleep 10
[[ $(sudo docker inspect -f '{{.State.Running}} {{.RestartCount}}' traefik) == 'true 0' ]] || bad "Traefik does not stay up"
sudo docker logs traefik 2>&1 | grep -iE 'provider.*error|client version|too old' && bad "Traefik cannot talk to Docker"
echo "ok: Traefik runs and reads Docker"

printf '{"username":"admin","password":"%s"}' "$(sudo cat /opt/homelabarr/secrets/default_admin_password)" |
  curl -s -o /dev/null -c "$jar" -H "Origin: $base" -H 'Content-Type: application/json' --data-binary @- "$base/api/auth/login"
csrf=$(awk '$6 == "hl_csrf" {print $7}' "$jar")
deploy() {
  curl -s -o /dev/null -b "$jar" -H "Origin: $base" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
    --data "{\"appId\":\"$1\",\"config\":{\"domain\":\"home.test\",\"DOMAIN\":\"home.test\"},\"mode\":{\"type\":\"$2\"}}" "$base/api/deploy"
}
open_by_name() { curl -sk "${@:2}" -m 5 --resolve "$1.home.test:443:127.0.0.1" "https://$1.home.test/"; }
deploy sonarr traefik
for _ in $(seq 40); do
  code=$(open_by_name sonarr -L -o /dev/null -w '%{http_code}')
  [[ $code == 200 ]] && break; sleep 5
done
sudo docker inspect -f '{{json .Config.Labels}}' sonarr | tr ',' '\n' | grep traefik
[[ $code == 200 ]] || bad "an app deployed in Traefik mode answers $code at its own name"
sudo docker logs traefik 2>&1 | grep -i 'nonexistent certificate resolver' && bad "the app asks for a certificate resolver the guide never sets up"
echo "ok: an app deployed in Traefik mode opens at its own name"

bash -e authelia-steps.sh || bad "a step in the Authelia part of the guide failed"
for _ in $(seq 20); do [[ $(open_by_name auth -o /dev/null -w '%{http_code}') == 200 ]] && break; sleep 3; done
[[ $(open_by_name auth -o /dev/null -w '%{http_code}') == 200 ]] || { sudo docker logs --tail 20 authelia; bad "Authelia does not open"; }
answer=$(curl -sk --resolve auth.home.test:443:127.0.0.1 -H 'Content-Type: application/json' -d '{"username":"admin","password":"choose-a-password"}' https://auth.home.test/api/firstfactor)
[[ $answer == *'"OK"'* ]] || bad "the login from the guide does not work: $answer"
echo "ok: Authelia opens and the login works"
for pair in 'radarr authelia' 'prowlarr traefik'; do
  read -r app mode <<<"$pair"
  deploy "$app" "$mode"
  for _ in $(seq 40); do
    where=$(open_by_name "$app" -o /dev/null -w '%{http_code} %{redirect_url}')
    [[ $where == 302\ https://auth.home.test/* ]] && break; sleep 5
  done
  [[ $where == 302\ https://auth.home.test/* ]] || bad "$app in $mode mode does not ask for the login: $where"
  echo "ok: with Authelia set up, an app deployed in $mode mode asks for the login"
done
