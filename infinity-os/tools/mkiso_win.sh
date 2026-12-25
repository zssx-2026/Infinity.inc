#!/bin/bash
# mkiso_win.sh - build the ISO the way Windows install media is built: the FAT
# EFI boot image lives as a file inside the ISO9660 tree and the El Torito EFI
# entry points at that file's extent (no appended partition, no hybrid MBR).
set -e
cd "$(dirname "$0")/.." || exit 1
OUT=${1:-build/Infinity-26.01pn-amd64.iso}

make kernel >/dev/null
x86_64-w64-mingw32-gcc -c boot/efi.c -o build/efi.o -ffreestanding -fno-stack-protector \
    -fno-builtin -mno-red-zone -O2
nasm -f win64 boot/thunk.asm -o build/thunk.o
x86_64-w64-mingw32-ld -m i386pep --subsystem 10 --image-base 0x10000000 \
    --enable-reloc-section -e efi_main -o build/BOOTX64.EFI build/efi.o build/thunk.o \
    2>/dev/null || true

if [ ! -f build/payload.bin ]; then
  make assets >/dev/null
  python3 tools/mkpayload.py build/payload.bin \
    font13=assets/font_13.bin font15=assets/font_15.bin font19=assets/font_19.bin \
    font27=assets/font_27.bin boot1=build/stage1hdd.bin boot2=build/stage2.bin \
    kern=build/infinity.bin efi=build/BOOTX64.EFI
fi

rm -f build/efisys.img
mformat -i build/efisys.img -C -f 1440 ::
mmd -i build/efisys.img ::/EFI
mmd -i build/efisys.img ::/EFI/BOOT
mcopy -i build/efisys.img build/BOOTX64.EFI ::/EFI/BOOT/
mcopy -i build/efisys.img build/infinity.bin ::/kernel.bin
mcopy -i build/efisys.img build/payload.bin ::/payload.bin

rm -rf build/isodir
mkdir -p build/isodir/EFI/BOOT build/isodir/boot build/isodir/sources
cp build/BOOTX64.EFI build/isodir/EFI/BOOT/
cp build/efisys.img build/isodir/boot/efisys.img
cp build/infinity.bin build/isodir/sources/kernel.bin
cp build/payload.bin build/isodir/sources/payload.bin

xorriso -as mkisofs -o "$OUT" -V INFINITY_2601PN \
    -eltorito-alt-boot -e boot/efisys.img -no-emul-boot \
    -isohybrid-gpt-basdat build/isodir 2>&1 | tail -2
ls -l "$OUT" | awk '{print $5, $9}'
