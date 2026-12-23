#!/usr/bin/env bash
# Boots a brand-new cloud image as a virtual machine, with one ordinary user, the way a customer's
# server starts out. Then: vm.sh run FILE... follows instructions on it.
# Usage: vm.sh boot IMAGE_URL | vm.sh ssh COMMAND | vm.sh reboot
set -euo pipefail
W=${VM_DIR:-/tmp/vm}
SSH=(ssh -i "$W/key" -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 customer@127.0.0.1)

wait_ssh() {
  for _ in $(seq 60); do "${SSH[@]}" true 2>/dev/null && return; sleep 3; done
  echo "the machine did not come up"; tail -40 "$W/console.log"; exit 1
}

case $1 in
boot)
  mkdir -p "$W" && cd "$W"
  curl -fsSL -o disk.img "$2"
  qemu-img convert -O qcow2 disk.img disk.qcow2 && qemu-img resize -q disk.qcow2 30G
  ssh-keygen -q -t ed25519 -N '' -f key
  cat >user-data <<EOF
#cloud-config
users:
  - name: customer
    groups: [sudo, wheel]
    shell: /bin/bash
    sudo: 'ALL=(ALL) NOPASSWD:ALL'
    ssh_authorized_keys: ['$(cat key.pub)']
EOF
  echo "instance-id: walkthrough" >meta-data
  cloud-localds seed.img user-data meta-data
  qemu-system-x86_64 -enable-kvm -cpu host -smp 4 -m 6G -display none -daemonize \
    -serial "file:$W/console.log" -drive file=disk.qcow2,if=virtio -drive file=seed.img,if=virtio,format=raw \
    -nic user,model=virtio,hostfwd=tcp:127.0.0.1:2222-:22
  wait_ssh
  "${SSH[@]}" 'cloud-init status --wait >/dev/null 2>&1; . /etc/os-release; echo "$PRETTY_NAME"; command -v docker || echo "no docker"; command -v setfacl || echo "no setfacl"; command -v git || echo "no git"; id'
  ;;
ssh) shift; "${SSH[@]}" "$@" ;;
reboot) "${SSH[@]}" 'sudo reboot' || true; sleep 8; wait_ssh ;;
esac
