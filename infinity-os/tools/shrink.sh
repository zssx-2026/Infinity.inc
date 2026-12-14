#!/bin/sh
# Drop scratch artifacts: raw/qcow2 disk images, screenshots, serial logs, old ISOs.
cd "$(dirname "$0")/.." || exit 1
rm -f build/*.raw build/*.qcow2 build/*.ppm build/*.log build/*.png
rm -f build/half.iso build/diag.iso build/tiny.iso build/out.iso build/out2.iso
rm -rf build/espdir
du -sh build
