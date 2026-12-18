#!/bin/bash
# uefi_test.sh [seconds] [disk.img] - build kernel + EFI loader, boot under OVMF
# with an optional AHCI disk, then dump serial output and a screenshot.
set -e
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
SECS=${1:-20}
DISK=$2

make kernel >/dev/null
x86_64-w64-mingw32-gcc -c boot/efi.c -o build/efi.o -ffreestanding -fno-stack-protector \
    -fno-builtin -mno-red-zone -O2
nasm -f win64 boot/thunk.asm -o build/thunk.o
x86_64-w64-mingw32-ld -m i386pep --subsystem 10 --image-base 0x10000000 \
    --enable-reloc-section -e efi_main -o build/BOOTX64.EFI build/efi.o build/thunk.o \
    2>/dev/null || true
./build/fatgen build/esp.img build/BOOTX64.EFI build/infinity.bin build/payload.bin >/dev/null

pkill -9 qemu-system-x86 2>/dev/null || true
sleep 1
cp /usr/share/OVMF/OVMF_VARS_4M.fd build/vars.fd
rm -f build/f.log /tmp/u.sock
DISKARGS=""
if [ -n "$DISK" ]; then
  if [ ! -f "$DISK" ]; then qemu-img create -f raw "$DISK" 16G >/dev/null; fi
  DISKARGS="-drive if=none,id=hd0,file=$DISK,format=raw,cache=unsafe -device ide-hd,drive=hd0,bus=ide.1"
fi
setsid qemu-system-x86_64 -machine q35 -m 512 -vga std \
    -drive if=none,id=esp,format=raw,file=build/esp.img -device ide-hd,drive=esp,bus=ide.0 $DISKARGS \
    -drive if=pflash,format=raw,unit=0,file=/usr/share/OVMF/OVMF_CODE_4M.fd,readonly=on \
    -drive if=pflash,format=raw,unit=1,file=build/vars.fd \
    -display none -serial file:build/f.log \
    -monitor unix:/tmp/u.sock,server,nowait >build/q.out 2>&1 </dev/null &
sleep "$SECS"
printf 'screendump build/uefi.ppm\nquit\n' | nc -U -q1 /tmp/u.sock >/dev/null 2>&1 || true
sleep 1
python3 -c 'from PIL import Image; Image.open("build/uefi.ppm").save("build/uefi.png")' 2>/dev/null || true
tr -d '\000' < build/f.log | grep -vE '^(st=|sig=|bs=|bslo|bshi|rtlo|rthi|vt32|hp16|EFI ENTRY)' | tail -c 900
