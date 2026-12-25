#!/bin/bash
# accept.sh - one-shot acceptance run: install from the ISO, walk the OOBE with
# Enter-only typing, reboot, log in, and print the log lines that prove each
# step (including the encrypted volume unlock).
set -e
cd "$(dirname "$0")/.." || exit 1
ISO=${1:-build/win_shell.iso}
DISK=${2:-build/acc.qcow2}
rm -f "$DISK" build/acc_install.log build/acc_boot.log
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

sh tools/edk_nvme.sh "$ISO" "$DISK" build/acc_install.log 4491
sleep 26
# installer: next page, then confirm
python3 tools/nvwalk.py 4491 key:ret sleep:2 key:ret sleep:45 >/dev/null 2>&1
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

# installed system: OOBE with Enter walking the account fields, then log in
sh tools/nvtest.sh "$DISK" 4492 build/acc_boot.log 30 \
    key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 \
    key:tab key:ret sleep:2 key:tab key:ret sleep:3 \
    sleep:1 type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:2 key:ret sleep:5 key:ret sleep:6 \
    type:pass1234 sleep:2 key:ret sleep:8 2>/dev/null

echo "--- install log"
grep -a "disk\] UEFI\|ifs\] saved" build/acc_install.log || true
echo "--- boot log"
grep -a "oobe\]\|ifs\] volume\|ifs\] mounted\|ifs\] saved" build/acc_boot.log || true
echo "--- expectations"
echo "  [ifs] volume encryption enabled   encryption switched on in the OOBE"
echo "  [oobe] components=...             account created"
echo "  [ifs] volume unlocked             password accepted, key loaded"
