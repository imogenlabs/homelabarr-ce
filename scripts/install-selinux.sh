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
  # Folders moved in from elsewhere keep their old mark, so look inside too. Not in /mnt/data:
  # that can be a whole media library, and someone else's.
  if [ "$dir" = /mnt/data ]; then
    case $(stat -c %C "$dir") in *:container_file_t:*) continue ;; esac
  elif [ -z "$(find "$dir" ! -context '*:container_file_t:*' -print -quit)" ]; then
    continue
  fi
  # Someone's own files may be shared in another way that depends on their mark. Ask, do not change.
  if [ "$dir" = /mnt/data ] && [ -n "$(ls -A "$dir")" ]; then
    echo "SELinux keeps apps out of $dir. To let them in: sudo chcon -R -t container_file_t $dir"
    continue
  fi
  mark "$dir"
done
