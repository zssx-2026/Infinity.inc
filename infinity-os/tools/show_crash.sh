#!/bin/bash
cd "$(dirname "$0")/.." || exit 1
for f in build/crash_boot.log build/crash_after.log build/crash_consent.log; do
    echo "== $f"
    grep -a "crash\]\|PANIC\|key\]" "$f" 2>/dev/null | head -8
done
