#!/usr/bin/env bash
# Build the Infinity OS install medium with both firmware entries, the way a
# Windows ISO is laid out: a legacy BIOS El Torito entry (for SeaBIOS/QEMU and
# CSM machines) plus the UEFI entry at /efi/microsoft/boot/efisys.bin, which is
# the exact path Microsoft media uses.
set -e
cd "$(dirname "$0")/.."
OUT=${1:-build/win_shell.iso}
STAGE=build/isostage

bash tools/mkiso_win.sh build/base_win.iso

rm -rf "$STAGE"
mkdir -p "$STAGE/boot" "$STAGE/efi/microsoft/boot"
cp build/efisys.img "$STAGE/efi/microsoft/boot/efisys.bin"
cp build/efisys.img "$STAGE/boot/efisys.img"
cp build/infinity.bin "$STAGE/boot/kernel.bin"
cp build/payload.bin "$STAGE/boot/payload.bin"
cp build/BOOTX64.EFI "$STAGE/boot/BOOTX64.EFI"
if [ -f build/stage1hdd.bin ]; then
  cp build/stage1hdd.bin "$STAGE/boot/stage1.bin"
  cp build/stage2.bin "$STAGE/boot/stage2.bin" 2>/dev/null || true
fi

rm -f "$OUT"
if [ -f "$STAGE/boot/stage1.bin" ]; then
  xorriso -as mkisofs -iso-level 3 -J -joliet-long -V INFINITY26P1 \
    -b boot/stage1.bin -no-emul-boot -boot-load-size 1 -boot-info-table \
    -eltorito-alt-boot -e efi/microsoft/boot/efisys.bin -no-emul-boot \
    -isohybrid-gpt-basdat -o "$OUT" "$STAGE" >/dev/null 2>&1
else
  xorriso -as mkisofs -iso-level 3 -J -joliet-long -V INFINITY26P1 \
    -eltorito-alt-boot -e efi/microsoft/boot/efisys.bin -no-emul-boot \
    -isohybrid-gpt-basdat -o "$OUT" "$STAGE" >/dev/null 2>&1
fi
ls -l "$OUT"
