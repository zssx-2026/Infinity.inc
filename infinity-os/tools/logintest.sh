#!/bin/bash
# logintest.sh - install with encryption, then prove a wrong password is
# rejected and the right one unlocks the volume.
set -e
cd "$(dirname "$0")/.." || exit 1
ISO=${1:-build/win_shell.iso}
DISK=${2:-build/login.qcow2}
rm -f "$DISK" build/login_install.log build/login_boot.log
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

sh tools/edk_nvme.sh "$ISO" "$DISK" build/login_install.log 4471
sleep 26
python3 tools/nvwalk.py 4471 key:ret sleep:2 key:ret sleep:45 >/dev/null 2>&1
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

# OOBE (account + password), then log out to the login screen is not needed:
# the account page ends on the login screen, where the password is asked again.
sh tools/nvtest.sh "$DISK" 4472 build/login_boot.log 30 \
    key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 \
    key:tab key:ret sleep:2 key:tab key:ret sleep:3 \
    sleep:1 type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:2 key:ret sleep:6 \
    type:wrongpass sleep:2 key:ret sleep:5 \
    type:pass1234 sleep:2 key:ret sleep:8 2>/dev/null

echo "--- encryption setup"
grep -a "ifs\] volume encryption enabled\|ifs\] recovery keys wrapped\|ifs\] saved" build/login_boot.log | head -4
echo "--- wrong password must not unlock, right one must"
grep -a "wrong password\|ifs\] volume unlocked\|ifs\] mounted 2\|armed" build/login_boot.log | head -6
