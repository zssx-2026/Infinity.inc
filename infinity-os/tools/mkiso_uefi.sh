#!/bin/bash
# mkiso_uefi.sh - build the UEFI bootable Infinity OS ISO.
# The ESP (FAT12, 1.44 MB, like a Windows efisys.bin) is appended as a GPT
# partition and also declared as the El Torito EFI boot image, which is the
# combination every UEFI firmware (VMware, OVMF, real hardware) boots.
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

# EFI system partition image
rm -f build/esp12.img
mformat -i build/esp12.img -C -f 1440 ::
mmd -i build/esp12.img ::/EFI
mmd -i build/esp12.img ::/EFI/BOOT
mcopy -i build/esp12.img build/BOOTX64.EFI ::/EFI/BOOT/
mcopy -i build/esp12.img build/infinity.bin ::/kernel.bin
mcopy -i build/esp12.img build/payload.bin ::/payload.bin

# runtime assets (fonts, boot stages, kernel, EFI app)
if [ ! -f build/payload.bin ]; then
  make assets >/dev/null
  python3 tools/mkpayload.py build/payload.bin     font13=assets/font_13.bin font15=assets/font_15.bin font19=assets/font_19.bin     font27=assets/font_27.bin boot1=build/stage1hdd.bin boot2=build/stage2.bin     kern=build/infinity.bin efi=build/BOOTX64.EFI
fi

# ISO9660 tree
rm -rf build/isodir
mkdir -p build/isodir/EFI/BOOT
cp build/BOOTX64.EFI build/isodir/EFI/BOOT/
cp build/infinity.bin build/isodir/kernel.bin
cp build/payload.bin build/isodir/payload.bin

xorriso -as mkisofs -o "$OUT" -V INFINITY_2601PN \
    -append_partition 2 0xef build/esp12.img \
    -e --interval:appended_partition_2:all:: -no-emul-boot \
    -isohybrid-gpt-basdat build/isodir 2>&1 | tail -2
ls -l "$OUT" | awk '{print $5, $9}'
