#!/bin/bash
# wait_crash.sh - wait for the crash test to write its last log, then print the
# evidence lines that matter.
cd "$(dirname "$0")/.." || exit 1
for i in $(seq 1 100); do
    [ -f build/crash_after.log ] && break
    sleep 5
done
echo "=== bugcheck"
grep -a "crash\|KERNEL PANIC" build/crash_boot.log 2>/dev/null || echo none
echo "=== last ifs lines before the fault"
grep -a "ifs\] saved\|ifs\] mounted" build/crash_boot.log 2>/dev/null | tail -3
echo "=== next boot"
grep -a "crash" build/crash_after.log 2>/dev/null || echo none
echo "=== nvme completion mismatches"
grep -ac "cid mismatch" build/crash_boot.log 2>/dev/null
grep -ac "cid mismatch" build/crash_after.log 2>/dev/null
