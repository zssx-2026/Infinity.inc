#!/bin/bash
# cdinstall_test.sh - boot the ISO from CD with a target disk, screenshot the
# installer so we can see whether the disk is detected.
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
SECS=${1:-24}

bash tools/mkiso_uefi.sh build/Infinity-26P1-amd64.iso >/dev/null 2>&1
[ -f build/target.qcow2 ] || qemu-img create -f qcow2 build/target.qcow2 16G >/dev/null

pkill -9 qemu-system-x86 2>/dev/null
sleep 1
cp /usr/share/OVMF/OVMF_VARS_4M.fd build/vars.fd
rm -f build/c.log /tmp/c.sock
setsid qemu-system-x86_64 -machine q35 -m 1024 -vga std -cdrom build/Infinity-26P1-amd64.iso \
    -drive if=none,id=hd0,file=build/target.qcow2,format=qcow2,cache=unsafe \
    -device ide-hd,drive=hd0,bus=ide.0 \
    -drive if=pflash,format=raw,unit=0,file=/usr/share/OVMF/OVMF_CODE_4M.fd,readonly=on \
    -drive if=pflash,format=raw,unit=1,file=build/vars.fd \
    -display none -serial file:build/c.log \
    -monitor unix:/tmp/c.sock,server,nowait >build/qc.out 2>&1 </dev/null &
sleep "$SECS"
printf 'screendump build/cd.ppm\nquit\n' | timeout 5 nc -U -q1 /tmp/c.sock >/dev/null 2>&1 || true
sleep 1
python3 -c 'from PIL import Image; Image.open("build/cd.ppm").save("build/cd.png")' 2>/dev/null || true
tr -d '\000' < build/c.log | grep -E 'disk\]|ahci\] port .*sectors|INFINITY' | tail -4
