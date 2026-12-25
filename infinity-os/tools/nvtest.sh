#!/bin/bash
# nvtest.sh - boot an installed disk on UEFI firmware and drive it, all in one
# shell so the QEMU process outlives the monitor interaction.
#   nvtest.sh <disk> <port> <log> <boot_seconds> <nvwalk steps...>
set -e
cd "$(dirname "$0")/.." || exit 1
DISK=$1
PORT=$2
LOG=$3
WAIT=$4
shift 4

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
if [ -n "$VARS_SRC" ]; then
    cp "$VARS_SRC" build/vars.fd
elif [ ! -f build/vars.fd ]; then
    dd if=/dev/zero of=build/vars.fd bs=1024 count=528 status=none
fi

pkill -9 -f "monitor telnet:127.0.0.1:$PORT" 2>/dev/null || true
rm -f "$LOG"
qemu-system-x86_64 -machine q35 -m 2048 -smp 2 \
    -drive if=pflash,format=raw,readonly=on,file="$FW" \
    -drive if=pflash,format=raw,file=build/vars.fd \
    -drive file="$DISK",if=none,id=d0,format=qcow2 \
    -device nvme,drive=d0,serial=INFINITY \
    -vga std -serial file:"$LOG" -display none \
    -monitor telnet:127.0.0.1:"$PORT",server,nowait &
QPID=$!
sleep "$WAIT"
python3 tools/nvwalk.py "$PORT" "$@" || true
kill -9 $QPID 2>/dev/null || true
