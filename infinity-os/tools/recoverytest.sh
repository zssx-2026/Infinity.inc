#!/bin/bash
# recoverytest.sh - install with encryption, then unlock the volume from the
# login screen with one of the recovery codes the OOBE handed out.
set -e
cd "$(dirname "$0")/.." || exit 1
ISO=${1:-build/win_shell.iso}
DISK=${2:-build/rec.qcow2}
rm -f "$DISK" build/rec_install.log build/rec_oobe.log build/rec_unlock.log
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

sh tools/edk_nvme.sh "$ISO" "$DISK" build/rec_install.log 4461
sleep 26
python3 tools/nvwalk.py 4461 key:ret sleep:2 key:ret sleep:45 >/dev/null 2>&1
pkill -9 qemu-system-x86 2>/dev/null || true
sleep 2

# OOBE: account, password, encryption on, recovery codes generated
sh tools/nvtest.sh "$DISK" 4462 build/rec_oobe.log 30 \
    key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 key:ret sleep:2 \
    key:tab key:ret sleep:2 key:tab key:ret sleep:3 \
    sleep:1 type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:1 key:ret sleep:1 \
    type:pass1234 sleep:2 key:ret sleep:8 2>/dev/null

CODE=$(strings -a "$DISK" | grep -E '^[A-Z2-9]{4}-[A-Z2-9]{4,7}-[A-Z2-9]{4,7}-[A-Z2-9]{4,7}$' | head -1)
echo "recovery code found on disk: ${CODE:-NONE}"
if [ -z "$CODE" ]; then
    exit 1
fi

# second boot: at the login screen, type the recovery code instead of a password
sh tools/nvtest.sh "$DISK" 4463 build/rec_unlock.log 30 \
    sleep:2 type:"$CODE" sleep:2 key:ret sleep:8 2>/dev/null

echo "--- oobe"
grep -a "encryption enabled\|recovery keys wrapped" build/rec_oobe.log | head -3
echo "--- unlock with the recovery code"
grep -a "recovery code\|volume unlocked\|mounted 24" build/rec_unlock.log | head -5
