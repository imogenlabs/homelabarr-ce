#!/bin/sh
# dpkg says "remove" or "upgrade", rpm says how many versions stay. Only a real removal stops it.
case "$1" in remove | 0) ;; *) exit 0 ;; esac
if [ -d /run/systemd/system ]; then systemctl disable --now homelabarr.service >/dev/null 2>&1 || true; fi
/usr/bin/homelabarr stop >/dev/null 2>&1 || true
echo "HomelabARR is removed. Your apps keep running, and your accounts, keys and settings are still here."
