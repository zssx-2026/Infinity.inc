#!/bin/bash
# edk_ahci.sh - boot the ISO on EDK2 with a SATA disk (regression check)
set -e
cd "$(dirname "$0")/.." || exit 1
ISO=${1:-build/win_shell.iso}
DISK=${2:-build/ahci.qcow2}
LOG=${3:-build/ahci.log}
PORT=${4:-4483}
FW=/mnt/d/program/qemu/share/edk2-x86_64-code.fd

[ -f "$DISK" ] || qemu-img create -f qcow2 "$DISK" 16G >/dev/null
[ -f build/vars.fd ] || dd if=/dev/zero of=build/vars.fd bs=1024 count=528 status=none
pkill -9 -f "monitor telnet:127.0.0.1:$PORT" 2>/dev/null || true
sleep 1
rm -f "$LOG"
qemu-system-x86_64 -machine q35 -m 2048 -smp 2 \
    -drive if=pflash,format=raw,readonly=on,file="$FW" \
    -drive if=pflash,format=raw,file=build/vars.fd \
    -drive file="$DISK",if=none,id=sd0,format=qcow2 \
    -device ide-hd,drive=sd0,bus=ide.0 \
    -cdrom "$ISO" -boot d -vga std -serial file:"$LOG" -display none \
    -monitor telnet:127.0.0.1:"$PORT",server,nowait &
sleep 1
echo "started; monitor 127.0.0.1:$PORT"
