#!/usr/bin/env bash
# Follows the FAQ's backup, changes something, follows its restore, and checks that the change is gone.
# Usage: backup.sh BACKUP_STEPS RESTORE_STEPS
set -euo pipefail
ip=$(hostname -I | awk '{print $1}'); base=http://$ip:8084; jar=$(mktemp)
sign_in() {
  printf '{"username":"admin","password":"%s"}' "$(sudo cat /opt/homelabarr/secrets/default_admin_password)" |
    curl -fsS -o /dev/null --retry 30 --retry-delay 3 --retry-all-errors -c "$jar" -H "Origin: $base" -H 'Content-Type: application/json' --data @- "$base/api/auth/login"
}
users() { curl -fsS -b "$jar" "$base/api/auth/users"; }

cp my-app.yml /opt/homelabarr/apps/myapps/kept.yml
before=$(sudo sha256sum /opt/homelabarr/secrets/sqlcipher_key)
bash -l "$1"
[[ $(sudo stat -c '%a %U' /root/homelabarr-backup.tar.gz) == '600 root' ]] || { echo "CHECK FAILED: others can read the backup"; exit 1; }
echo "ok: the backup is there and only root can read it"

sign_in
curl -fsS -o /dev/null -b "$jar" -H "Origin: $base" -H 'X-Requested-With: XMLHttpRequest' -H "X-CSRF-Token: $(awk '$6 == "hl_csrf" {print $7}' "$jar")" \
  -H 'Content-Type: application/json' -d '{"username":"afterwards","email":"a@example.com","password":"a-strong-password","role":"user"}' "$base/api/auth/users"
users | grep -q afterwards || { echo "CHECK FAILED: the test account was not made"; exit 1; }
# A new server has keys of its own until the backup brings the old ones back.
echo different | sudo tee /opt/homelabarr/secrets/sqlcipher_key >/dev/null

rm /opt/homelabarr/apps/myapps/kept.yml

bash -l "$2"
sign_in
users | grep -q '"admin"' || { echo "CHECK FAILED: the accounts are not back"; exit 1; }
users | grep -q afterwards && { echo "CHECK FAILED: the restore changed nothing"; exit 1; }
[[ $(sudo sha256sum /opt/homelabarr/secrets/sqlcipher_key) == "$before" ]] || { echo "CHECK FAILED: the keys are not back"; exit 1; }
[[ -f /opt/homelabarr/apps/myapps/kept.yml ]] || { echo "CHECK FAILED: the customer's own app file is not back"; exit 1; }
echo "ok: the restore brought back the accounts, the keys and the customer's own app file"
