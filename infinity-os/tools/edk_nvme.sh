#!/bin/bash
# edk_nvme.sh - boot the ISO on UEFI firmware with an NVMe target disk and
# drive the installer through the QEMU monitor.
set -e
cd "$(dirname "$0")/.." || exit 1
ISO=${1:-build/win_shell.iso}
DISK=${2:-build/nv.qcow2}
LOG=${3:-build/nvme_install.log}
PORT=${4:-4481}

# prefer the firmware the machine already has; fall back to the OVMF build
# that ships with qemu so a missing copy in the qemu install is not fatal
FW=${EDK_FW:-/mnt/d/program/qemu/share/edk2-x86_64-code.fd}
VARS_SRC=
if [ ! -f "$FW" ]; then
    FW=/usr/share/OVMF/OVMF_CODE_4M.fd
    VARS_SRC=/usr/share/OVMF/OVMF_VARS_4M.fd
fi
if [ ! -f "$FW" ]; then
    echo "no uefi firmware found" >&2
    exit 1
fi

if [ ! -f "$DISK" ]; then
    qemu-img create -f qcow2 "$DISK" 16G >/dev/null
fi
if [ -n "$VARS_SRC" ]; then
    cp "$VARS_SRC" build/vars.fd
elif [ ! -f build/vars.fd ]; then
    dd if=/dev/zero of=build/vars.fd bs=1024 count=528 status=none
fi
pkill -9 -f "monitor telnet:127.0.0.1:$PORT" 2>/dev/null || true
sleep 1
rm -f "$LOG"
qemu-system-x86_64 -machine q35 -m 2048 -smp 2 \
    -drive if=pflash,format=raw,readonly=on,file="$FW" \
    -drive if=pflash,format=raw,file=build/vars.fd \
    -drive file="$DISK",if=none,id=d0,format=qcow2 \
    -device nvme,drive=d0,serial=INFINITY \
    -cdrom "$ISO" -boot d -vga std -serial file:"$LOG" -display none \
    -monitor telnet:127.0.0.1:"$PORT",server,nowait &
sleep 1
echo "started; monitor 127.0.0.1:$PORT log $LOG"
