#!/usr/bin/env bash
# Fedora's and openSUSE's own Docker run with SELinux: a container may only use folders that are
# marked for containers. Mark the two folders apps keep their files in, and any folder given here.
# SELinux stays on.
set -eu
[ "$EUID" -eq 0 ] || { echo "must be root"; exit 1; }
docker info -f '{{.SecurityOptions}}' 2>/dev/null | grep -q name=selinux || exit 0

mark() {
  # The rule keeps the mark when the system relabels its files.
  if command -v semanage >/dev/null; then
    semanage fcontext -a -t container_file_t "$1(/.*)?" 2>/dev/null || semanage fcontext -m -t container_file_t "$1(/.*)?"
  fi
  chcon -R -t container_file_t "$1"
}

for dir in /opt/appdata /mnt/data "$@"; do
  [ -d "$dir" ] || install -d "$dir"
  case $(stat -c %C "$dir") in *:container_file_t:*) continue ;; esac
  # Someone's own files may be shared in another way that depends on their mark. Ask, do not change.
  if [ "$dir" = /mnt/data ] && [ -n "$(ls -A "$dir")" ]; then
    echo "SELinux keeps apps out of $dir. To let them in: sudo chcon -R -t container_file_t $dir"
    continue
  fi
  mark "$dir"
done
