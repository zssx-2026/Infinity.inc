#!/usr/bin/env bash
# Boot the install medium on the QEMU-shipped EDK2 firmware with an AHCI SSD,
# walk the installer with keyboard input, and capture the result.
set -e
cd "$(dirname "$0")/.."
FW=${FW:-/mnt/d/program/qemu/share/edk2-x86_64-code.fd}
DISK=${DISK:-build/ahci.qcow2}
LOG=build/edk_install.log
SHOT=${1:-install_done}

pkill -9 qemu-system-x86 2>/dev/null || true
rm -f "$DISK" "$LOG"
[ -f build/vars.fd ] || dd if=/dev/zero of=build/vars.fd bs=1024 count=528 status=none
qemu-img create -f qcow2 "$DISK" 16G >/dev/null

qemu-system-x86_64 -machine q35 -m 2048 -smp 4 \
  -drive if=pflash,format=raw,readonly=on,file="$FW" \
  -drive if=pflash,format=raw,file=build/vars.fd \
  -device ahci,id=ahci \
  -drive file="$DISK",if=none,id=d0,format=qcow2 \
  -device ide-hd,drive=d0,bus=ahci.0 \
  -cdrom build/win_shell.iso -boot d -vga std -display none \
  -monitor telnet:127.0.0.1:4478,server,nowait -serial file:"$LOG" >/dev/null 2>&1 &
QPID=$!
sleep 25

mon() { timeout 6 bash -c "exec 3<>/dev/tcp/127.0.0.1/4478; printf '$1\n' >&3; sleep 1" || true; }
shot() { mon "screendump build/$1.ppm"; sleep 2; python3 -c "import PIL.Image as I; I.open('build/$1.ppm').save('build/$1.png')" || true; }

shot "$SHOT-0"
# installer: welcome -> disk -> confirm -> install
for i in 1 2 3 4 5 6; do
  mon "sendkey tab"; mon "sendkey ret"; sleep 2
done
shot "$SHOT-1"
for i in 1 2 3 4 5 6 7 8; do
  mon "sendkey ret"; sleep 2
done
sleep 45
shot "$SHOT"
kill -9 $QPID 2>/dev/null || true
pkill -9 qemu-system-x86 2>/dev/null || true
echo "--- log tail:"
tr -d '\000' < "$LOG" | tail -12
