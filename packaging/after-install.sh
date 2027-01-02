#!/bin/sh
# dpkg and rpm both run this, for a new install and for an update. Downloading here would make
# the whole system update wait or fail, so the service does that by itself.
set -e
[ -d /run/systemd/system ] || exit 0
systemctl daemon-reload
systemctl enable homelabarr.service >/dev/null 2>&1 || true
systemctl restart --no-block homelabarr.service || true
echo "HomelabARR is being set up in the background. See how it is going: sudo homelabarr status"
