#!/bin/bash
# crashtest.sh - prove the panic handoff end to end: force a bugcheck with two
# F12 taps on a booted system, then reboot, answer the consent prompt, and read
# the record back with the consent state it was given.
#   crashtest.sh [disk] [iso]
set -e
cd "$(dirname "$0")/.." || exit 1
DISK=${1:-build/crash.qcow2}
ISO=${2:-build/win_shell.iso}
rm -f build/crash_install.log build/crash_boot.log build/crash_after.log build/crash_consent.log
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

if [ ! -f "$DISK" ]; then
    sh tools/edk_nvme.sh "$ISO" "$DISK" build/crash_install.log 4493
    sleep 26
    python3 tools/nvwalk.py 4493 key:ret sleep:2 key:ret sleep:45 >/dev/null 2>&1
    pkill -9 qemu-system-x86 2>/dev/null || true
    sleep 2
fi

# first boot: OOBE, log in, then tap F12 twice to force the bugcheck
sh tools/nvtest.sh "$DISK" 4494 build/crash_boot.log 30 \
    key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 \
    key:tab key:ret sleep:2 key:tab key:ret sleep:3 \
    sleep:1 type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:2 key:ret sleep:5 key:ret sleep:6 \
    type:pass1234 sleep:2 key:ret sleep:8 \
    key:f12 sleep:2 key:f12 sleep:2 key:f12 sleep:4 2>/dev/null

# second boot: the record is offered, Enter grants the diagnostic consent
sh tools/nvtest.sh "$DISK" 4495 build/crash_after.log 24 key:ret sleep:8 2>/dev/null

# third boot: same record, now reported as consented
sh tools/nvtest.sh "$DISK" 4496 build/crash_consent.log 24 sleep:20 2>/dev/null

echo "--- bugcheck"
grep -a "forced bugcheck\|KERNEL PANIC" build/crash_boot.log || echo "  (no bugcheck seen)"
echo "--- record offered, consent asked"
grep -a "\[crash\]" build/crash_after.log || echo "  (no crash record reported)"
echo "--- next boot after consent"
grep -a "\[crash\]" build/crash_consent.log || echo "  (no crash record reported)"
