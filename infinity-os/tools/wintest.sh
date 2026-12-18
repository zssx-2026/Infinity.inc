#!/bin/bash
# wintest.sh - boot the reference Windows ISO under OVMF to validate the CD path
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
pkill -9 qemu-system-x86 2>/dev/null
sleep 1
SRC=$(find /mnt/d -maxdepth 2 -iname 'Windows11*.iso' 2>/dev/null | head -1)
echo "src=$SRC"
if [ -z "$SRC" ]; then
  echo "no windows iso"
  exit 1
fi
cp /usr/share/OVMF/OVMF_VARS_4M.fd build/vars.fd
rm -f build/w.log /tmp/w.sock
setsid qemu-system-x86_64 -machine q35 -m 1024 -vga std -cdrom "$SRC" \
  -drive if=pflash,format=raw,unit=0,file=/usr/share/OVMF/OVMF_CODE_4M.fd,readonly=on \
  -drive if=pflash,format=raw,unit=1,file=build/vars.fd \
  -display none -serial file:build/w.log \
  -monitor unix:/tmp/w.sock,server,nowait >build/q4.out 2>&1 </dev/null &
sleep 25
tr -d '\000' < build/w.log | grep -E 'BdsDxe' | tail -3
