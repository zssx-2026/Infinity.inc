#!/bin/bash
# compare.sh - dump the reference Windows ISO boot structures for comparison
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
SRC=$(find /mnt/d -maxdepth 2 -iname 'Windows11*.iso' 2>/dev/null | head -1)
echo "src=$SRC"
if [ -z "$SRC" ]; then exit 1; fi
echo "--- boot record (LBA 17)"
dd if="$SRC" bs=2048 skip=17 count=1 2>/dev/null | xxd -l 96
CAT=$(dd if="$SRC" bs=2048 skip=17 count=1 2>/dev/null | xxd -s 71 -l 4 -e | awk '{print $2}')
echo "catalog lba hex=$CAT"
CL=$((0x$CAT))
echo "--- catalog at $CL"
dd if="$SRC" bs=2048 skip=$CL count=1 2>/dev/null | xxd -l 160
echo "--- our iso"
dd if=build/Infinity-26P1-uefi.iso bs=2048 skip=17 count=1 2>/dev/null | xxd -l 96
dd if=build/Infinity-26P1-uefi.iso bs=2048 skip=19 count=1 2>/dev/null | xxd -l 160
