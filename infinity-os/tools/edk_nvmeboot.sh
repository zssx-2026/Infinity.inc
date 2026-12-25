#!/bin/bash
# edk_nvmeboot.sh - boot the installed NVMe disk alone on the EDK2 firmware
set -e
cd "$(dirname "$0")/.." || exit 1
DISK=${1:-build/nv.qcow2}
LOG=${2:-build/nvme_boot.log}
PORT=${3:-4482}
FW=/mnt/d/program/qemu/share/edk2-x86_64-code.fd

pkill -9 -f "monitor telnet:127.0.0.1:$PORT" 2>/dev/null || true
sleep 1
rm -f "$LOG"
qemu-system-x86_64 -machine q35 -m 2048 -smp 2 \
    -drive if=pflash,format=raw,readonly=on,file="$FW" \
    -drive if=pflash,format=raw,file=build/vars.fd \
    -drive file="$DISK",if=none,id=d0,format=qcow2 \
    -device nvme,drive=d0,serial=INFINITY \
    -vga std -serial file:"$LOG" -display none \
    -monitor telnet:127.0.0.1:"$PORT",server,nowait &
sleep 1
echo "started; monitor 127.0.0.1:$PORT log $LOG"
