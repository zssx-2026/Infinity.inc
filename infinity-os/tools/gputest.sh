#!/bin/bash
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
for d in std virtio qxl; do
  pkill -9 qemu-system-x86
  sleep 1
  rm -f build/f.log
  case $d in
    std) VA="-vga std" ;;
    virtio) VA="-device virtio-gpu-pci" ;;
    qxl) VA="-vga qxl" ;;
  esac
  setsid qemu-system-x86_64 -machine q35 -m 512 $VA \
    -drive format=raw,file=fat:rw:/tmp/esp \
    -drive if=pflash,format=raw,unit=0,file=/usr/share/OVMF/OVMF_CODE_4M.fd,readonly=on \
    -drive if=pflash,format=raw,unit=1,file=build/vars.fd \
    -display none -serial file:build/f.log -monitor unix:/tmp/u.sock,server,nowait \
    >build/q.out 2>&1 </dev/null &
  sleep 12
  echo "== $d"
  tr -d '\000' < build/f.log | grep -E 'all_st|all_n|gop_at|gop=|kern=|pay=' | head -5
done
pkill -9 qemu-system-x86
