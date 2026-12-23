#!/usr/bin/env bash
# Runs the API guide's own examples against a running install, with a real key.
set -uo pipefail
ip=$(hostname -I | awk '{print $1}'); base=http://$ip:8084; jar=$(mktemp)
printf '{"username":"admin","password":"%s"}' "$(sudo cat /opt/homelabarr/secrets/default_admin_password)" |
  curl -s -o /dev/null -c "$jar" -H "Origin: $base" -H 'Content-Type: application/json' --data-binary @- "$base/api/auth/login"
csrf=$(awk '$6 == "hl_csrf" {print $7}' "$jar")
HLR_KEY=$(curl -s -b "$jar" -H "Origin: $base" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' -d '{"name":"walkthrough"}' "$base/api/auth/api-keys" | grep -oE 'hlr_[A-Za-z0-9_-]+' | head -1)
[[ $HLR_KEY == hlr_* ]] || { echo "CHECK FAILED: no API key"; exit 1; }
failed=0
while IFS= read -r line; do
  [[ $line == curl* ]] || continue
  line=${line//YOUR-SERVER-IP/$ip}
  # The page starts a stopped container; this one is running until the example after it.
  [[ $line == *CONTAINER_ID/start ]] && sudo docker stop jellyfin >/dev/null
  line=${line//CONTAINER_ID\/start/jellyfin/start}; line=${line//CONTAINER_ID\/stop/jellyfin/stop}
  line=${line//CONTAINER_ID\/restart/jellyfin/restart}; line=${line//CONTAINER_ID\/logs/jellyfin/logs}
  [[ -n ${id:-} ]] && line=${line//YOUR_ID/$id}
  [[ $line == *CONTAINER_ID* || $line == *KEY_ID* || $line == *YOUR_ID* || $line == *hlr_your_key* ]] && continue
  code=$(eval "${line/curl/curl -s -m 60 -o /tmp/api.out -w '%{http_code}'}")
  [[ $line == */api/deploy\ * ]] && id=$(grep -oE '"deploymentId":"[^"]+' /tmp/api.out | cut -d'"' -f4)
  if [[ $code == 2* ]]; then echo "ok: $code ${line:0:110}"; else echo "FAILED: $code $line"; head -c 300 /tmp/api.out; echo; failed=1; fi
done < <(python3 - "$1" <<'P'
import re,sys
for b in re.findall(r'^```bash\s*\n(.*?)^```',open(sys.argv[1]).read(),re.M|re.S):
    print(re.sub(r"\\\n\s*",' ',re.sub(r"'\{\n.*?\}'",lambda m:' '.join(m.group(0).split()),b,flags=re.S)))
P
)
exit $failed
