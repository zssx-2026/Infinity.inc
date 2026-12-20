#!/usr/bin/env bash
# Install Infinity OS onto an NVMe namespace on the QEMU EDK2 firmware.
set -e
cd "$(dirname "$0")/.."
FW=${FW:-/mnt/d/program/qemu/share/edk2-x86_64-code.fd}
DISK=build/nvme_target.qcow2
LOG=build/nvme_install.log

pkill -9 qemu-system-x86 2>/dev/null || true
rm -f "$DISK" "$LOG"
[ -f build/vars.fd ] || dd if=/dev/zero of=build/vars.fd bs=1024 count=528 status=none
qemu-img create -f qcow2 "$DISK" 16G >/dev/null

qemu-system-x86_64 -machine q35 -m 2048 -smp 2 \
  -drive if=pflash,format=raw,readonly=on,file="$FW" \
  -drive if=pflash,format=raw,file=build/vars.fd \
  -device nvme,drive=d0,serial=INFINITY \
  -drive file="$DISK",if=none,id=d0,format=qcow2 \
  -cdrom build/win_shell.iso -boot d -vga std -display none \
  -monitor telnet:127.0.0.1:4481,server,nowait -serial file:"$LOG" >/dev/null 2>&1 &
QPID=$!
sleep 26

mon() { timeout 6 bash -c "exec 3<>/dev/tcp/127.0.0.1/4481; printf '$1\n' >&3; sleep 1" || true; }
for i in 1 2 3 4 5 6 7 8; do mon "sendkey tab"; mon "sendkey ret"; sleep 2; done
sleep 50
kill -9 $QPID 2>/dev/null || true
pkill -9 qemu-system-x86 2>/dev/null || true
echo "--- log:"
tr -d '\000' < "$LOG" | grep -aE "nvme|UEFI GPT|saved|fat|setup" | tail -12
