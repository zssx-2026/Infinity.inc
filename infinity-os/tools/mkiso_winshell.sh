#!/bin/bash
# mkiso_winshell.sh - Windows-install-media style bootable ISO:
#   * UEFI  : El Torito entry on /efi/microsoft/boot/efisys.bin, the exact
#             path Windows setup media uses, so every UEFI firmware finds it.
set -e
cd "$(dirname "$0")/.." || exit 1
OUT=${1:-build/win_shell.iso}

make kernel >/dev/null

x86_64-w64-mingw32-gcc -c boot/efi.c -o build/efi.o -ffreestanding -fno-stack-protector \
    -fno-builtin -mno-red-zone -fno-asynchronous-unwind-tables -O2
nasm -f win64 boot/thunk.asm -o build/thunk.o
x86_64-w64-mingw32-ld -m i386pep --subsystem 10 --image-base 0x10000000 \
    --enable-reloc-section -e efi_main -o build/BOOTX64.EFI build/efi.o build/thunk.o
objcopy --remove-section .comment build/BOOTX64.EFI 2>/dev/null || true

nasm -f bin boot/stage1.asm -o build/stage1.bin
nasm -f bin boot/stage2.asm -o build/stage2.bin

make assets >/dev/null
python3 tools/mkpayload.py build/payload.bin \
    font13=assets/font_13.bin font15=assets/font_15.bin font19=assets/font_19.bin \
    font27=assets/font_27.bin boot1=build/stage1.bin boot2=build/stage2.bin \
    kern=build/infinity.bin efi=build/BOOTX64.EFI

rm -f build/efisys.img
mformat -i build/efisys.img -C -f 1440 ::
mmd -i build/efisys.img ::/EFI
mmd -i build/efisys.img ::/EFI/BOOT
mcopy -i build/efisys.img build/BOOTX64.EFI ::/EFI/BOOT/BOOTX64.EFI
mcopy -i build/efisys.img build/infinity.bin ::/kernel.bin
mcopy -i build/efisys.img build/payload.bin ::/payload.bin

rm -rf build/isodir
mkdir -p build/isodir/boot build/isodir/efi/microsoft/boot
cp build/BOOTX64.EFI build/isodir/boot/BOOTX64.EFI
cp build/efisys.img build/isodir/boot/efisys.img
cp build/infinity.bin build/isodir/boot/kernel.bin
cp build/payload.bin build/isodir/boot/payload.bin
cp build/efisys.img build/isodir/efi/microsoft/boot/efisys.bin

xorriso -as mkisofs -o "$OUT" -V INFINITY_2601P1 \
    -eltorito-alt-boot -e efi/microsoft/boot/efisys.bin -no-emul-boot \
    -isohybrid-gpt-basdat build/isodir 2>&1 | tail -2
ls -l "$OUT" | awk '{print $5, $9}'
