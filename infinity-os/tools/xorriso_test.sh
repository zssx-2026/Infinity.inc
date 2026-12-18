#!/bin/bash
# xorriso_test.sh - build the same ISO with xorriso (reference implementation)
# and boot it under OVMF to find out whether our mkiso or the firmware is at fault
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
rm -rf /tmp/isodir
mkdir -p /tmp/isodir/EFI/BOOT
cp build/BOOTX64.EFI /tmp/isodir/EFI/BOOT/
cp build/infinity.bin /tmp/isodir/kernel.bin
cp build/payload.bin /tmp/isodir/payload.bin

xorriso -as mkisofs -o build/xo.iso -V INFINITY26P1 \
    -append_partition 2 0xef build/esp12.img \
    -e --interval:appended_partition_2:all:: -no-emul-boot \
    -isohybrid-gpt-basdat /tmp/isodir 2>&1 | tail -3

pkill -9 qemu-system-x86 2>/dev/null
sleep 1
cp /usr/share/OVMF/OVMF_VARS_4M.fd build/vars.fd
rm -f build/x.log /tmp/x.sock
setsid qemu-system-x86_64 -machine q35 -m 512 -vga std -cdrom build/xo.iso \
    -drive if=pflash,format=raw,unit=0,file=/usr/share/OVMF/OVMF_CODE_4M.fd,readonly=on \
    -drive if=pflash,format=raw,unit=1,file=build/vars.fd \
    -display none -serial file:build/x.log \
    -monitor unix:/tmp/x.sock,server,nowait >build/q6.out 2>&1 </dev/null &
sleep 20
tr -d '\000' < build/x.log | grep -E 'BdsDxe|INFINITY|fb=|kern=' | tail -3
