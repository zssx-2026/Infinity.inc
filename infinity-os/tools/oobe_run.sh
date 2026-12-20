#!/bin/bash
# oobe_run.sh - boot the installed disk and walk the OOBE with Enter presses,
# capturing screenshots along the way.
cd /mnt/d/dev/DeepSeekHarnessWorkspace/Infinity.inc/infinity-os || exit 1
STEPS=${1:-14}

pkill -9 qemu-system-x86 2>/dev/null
sleep 1
cp /usr/share/OVMF/OVMF_VARS_4M.fd build/vars.fd
rm -f build/o.log /tmp/o2.sock build/oob*.ppm build/oob*.png
setsid qemu-system-x86_64 -machine q35 -m 1024 -vga std \
    -drive if=none,id=hd0,file=build/target.qcow2,format=qcow2,cache=unsafe \
    -device ide-hd,drive=hd0,bus=ide.0 \
    -drive if=pflash,format=raw,unit=0,file=/usr/share/OVMF/OVMF_CODE_4M.fd,readonly=on \
    -drive if=pflash,format=raw,unit=1,file=build/vars.fd \
    -display none -serial file:build/o.log \
    -monitor unix:/tmp/o2.sock,server,nowait >build/qo.out 2>&1 </dev/null &
sleep 20

mon() { printf '%s\n' "$1" | timeout 5 nc -U -q1 /tmp/o2.sock >/dev/null 2>&1; }
shot() { mon "screendump build/$1.ppm"; sleep 2; python3 -c "import PIL.Image as I; I.open('build/$1.ppm').save('build/$1.png'); print('shot', '$1')" || echo "shot failed $1"; }

shot oob0
for i in $(seq 1 "$STEPS"); do
  mon "sendkey tab"; sleep 1
  mon "sendkey ret"; sleep 2
  if [ "$i" = "4" ]; then shot "oob$i"; fi
done
# account step: focus leaves the username field, so tab into the password pair
mon "sendkey tab"; sleep 1
for k in p a s s; do mon "sendkey $k"; sleep 1; done
mon "sendkey tab"; sleep 1
for k in p a s s; do mon "sendkey $k"; sleep 1; done
mon "sendkey ret"; sleep 4
shot oob7
mon "sendkey tab"; sleep 1
mon "sendkey ret"; sleep 6
shot final_$(date +%s)
sleep 4
shot oobend
tr -d '\000' < build/o.log | grep -E 'setup|oobe|ifs|user|oauth|login|panic' | tail -8
