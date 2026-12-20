#!/usr/bin/env bash
# Boot the installed disk alone on the EDK2 firmware and walk the out-of-box
# experience: region steps, then the account page with a typed password.
set -e
cd "$(dirname "$0")/.."
FW=${FW:-/mnt/d/program/qemu/share/edk2-x86_64-code.fd}
DISK=${DISK:-build/ahci.qcow2}
LOG=build/edk_oobe.log

pkill -9 qemu-system-x86 2>/dev/null || true
rm -f "$LOG"

qemu-system-x86_64 -machine q35 -m 2048 -smp 4 \
  -drive if=pflash,format=raw,readonly=on,file="$FW" \
  -drive if=pflash,format=raw,file=build/vars.fd \
  -device ahci,id=ahci \
  -drive file="$DISK",if=none,id=d0,format=qcow2 \
  -device ide-hd,drive=d0,bus=ahci.0 \
  -boot c -vga std -display none \
  -monitor telnet:127.0.0.1:4479,server,nowait -serial file:"$LOG" >/dev/null 2>&1 &
QPID=$!
sleep 26

mon() { timeout 6 bash -c "exec 3<>/dev/tcp/127.0.0.1/4479; printf '$1\n' >&3; sleep 1" || true; }
shot() { mon "screendump build/$1.ppm"; sleep 2; python3 -c "import PIL.Image as I; I.open('build/$1.ppm').save('build/$1.png')" || true; }

shot oobe_a
for i in 1 2 3 4 5 6 7; do mon "sendkey tab"; mon "sendkey ret"; sleep 2; done
shot oobe_b
# account page: username, password, confirm
for k in i n f; do mon "sendkey $k"; done
mon "sendkey tab"
for k in p a s s; do mon "sendkey $k"; done
mon "sendkey tab"
for k in p a s s; do mon "sendkey $k"; done
shot oobe_c
mon "sendkey ret"
sleep 4
shot oobe_d

kill -9 $QPID 2>/dev/null || true
pkill -9 qemu-system-x86 2>/dev/null || true
echo "--- log tail:"
tr -d '\000' < "$LOG" | tail -14
