#!/usr/bin/env bash
# Runs the API guide's own examples against a running install, with a real key.
set -uo pipefail
ip=$(hostname -I | awk '{print $1}'); base=http://$ip:8084; jar=$(mktemp)
printf '{"username":"admin","password":"%s"}' "$(sudo cat /opt/homelabarr/secrets/default_admin_password)" |
  curl -s -o /dev/null -c "$jar" -H "Origin: $base" -H 'Content-Type: application/json' --data-binary @- "$base/api/auth/login"
csrf=$(awk '$6 == "hl_csrf" {print $7}' "$jar")
HLR_KEY=$(curl -s -b "$jar" -H "Origin: $base" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' -d '{"name":"walkthrough"}' "$base/api/auth/api-keys" | grep -oE 'hlr_[A-Za-z0-9_-]+' | head -1)
[[ $HLR_KEY == hlr_* ]] || { echo "CHECK FAILED: no API key"; exit 1; }
python3 - "$1" > api-examples.txt <<'P' || { echo "CHECK FAILED: cannot read the examples"; exit 1; }
import re, sys
for b in re.findall(r'^```bash\s*\n(.*?)^```', open(sys.argv[1]).read(), re.M | re.S):
    print(re.sub(r"\\\n\s*", ' ', re.sub(r"'\{\n.*?\}'", lambda m: ' '.join(m.group(0).split()), b, flags=re.S)))
P
# The code an authenticator app would show for the setup link in the last answer.
mfa_code() { python3 -c '
import base64, hashlib, hmac, re, struct, time
key = base64.b32decode(re.search("secret=([A-Z2-7]+)", open("/tmp/api.out").read()).group(1))
mac = hmac.new(key, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1).digest()
at = mac[-1] & 15
print("%06d" % ((struct.unpack(">I", mac[at:at + 4])[0] & 0x7fffffff) % 1000000))'; }
failed=0 ran=0 deployment='' key=''
while IFS= read -r line; do
  [[ $line == curl* ]] || continue
  [[ $line == *hlr_your_key* ]] && continue
  case $line in
    # The page starts a stopped container; Jellyfin is running until the example after it.
    *CONTAINER_ID/start) sudo docker stop jellyfin >/dev/null ;;
    # Two-factor needs the code an authenticator app would show, and the real password.
    *mfa/verify*) otp=$(mfa_code)
      line=${line/123456/\'\"\$otp\"\'} ;;
    *mfa/disable*) pass=$(sudo cat /opt/homelabarr/secrets/default_admin_password); line=${line/YOUR-PASSWORD/\'\"\$pass\"\'} ;;
    # Something nobody misses.
    *DELETE*CONTAINER_ID) sudo docker create --name spare ghcr.io/imogenlabs/homelabarr-frontend:latest >/dev/null; line=${line/CONTAINER_ID/spare} ;;
  esac
  line=${line//YOUR-SERVER-IP/$ip}; line=${line//CONTAINER_ID/jellyfin}
  line=${line//YOUR_ID/$deployment}; line=${line//KEY_ID/$key}
  code=$(eval "${line/curl/curl -s -m 60 -o /tmp/api.out -w '%{http_code}'}")
  ran=$((ran + 1))
  [[ $line == */api/deploy\ * ]] && deployment=$(grep -oE '"deploymentId":"[^"]+' /tmp/api.out | cut -d'"' -f4)
  [[ $line == *POST*/auth/api-keys\ * ]] && key=$(grep -oE '"id":"[^"]+' /tmp/api.out | head -n 1 | cut -d'"' -f4)
  if [[ $code == 2* ]]; then echo "ok: $code ${line:0:110}"; else echo "FAILED: $code $line"; head -c 300 /tmp/api.out; echo; failed=1; fi
done < api-examples.txt
# The way back in for an owner who lost the phone and the codes, with the command from the page.
if sudo docker exec homelabarr-backend test -f server/disable-mfa.js; then
  state() { curl -sf -H "Authorization: Bearer $HLR_KEY" "$base/api/auth/mfa" > /tmp/mfa.json && python3 -c 'import json; print(json.load(open("/tmp/mfa.json"))["enabled"])'; }
  curl -s -X POST -H "Authorization: Bearer $HLR_KEY" "$base/api/auth/mfa/setup" > /tmp/api.out
  curl -s -o /dev/null -X POST -H "Authorization: Bearer $HLR_KEY" -H 'Content-Type: application/json' -d "{\"code\": \"$(mfa_code)\"}" "$base/api/auth/mfa/verify"
  [[ $(state) == True ]] || { echo "CHECK FAILED: two-factor did not turn on"; failed=1; }
  eval "$(grep -m1 'disable-mfa.js' "${1%/*}/web-dashboard.md")"
  [[ $(state) == False ]] && echo "ok: the recovery command turned two-factor off" || { echo "CHECK FAILED: the recovery command left two-factor on"; failed=1; }
else
  echo "not checked: the published image does not have the recovery command yet"
fi
[[ $ran -ge 15 ]] || { echo "CHECK FAILED: only $ran examples ran"; exit 1; }
exit $failed
