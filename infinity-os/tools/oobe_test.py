#!/usr/bin/env python3
"""Drive the installed system through OOBE and an Infinity OAuth sign-in.

  python3 oobe_test.py <iso> <disk.qcow2> <out-prefix>
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import install_test as it


def keys(q, seq, gap=0.35):
    for k in seq:
        q.cmd("sendkey " + k)
        time.sleep(gap)


def main():
    iso, disk, prefix = sys.argv[1], sys.argv[2], sys.argv[3]
    steps = int(os.environ.get("STEPS", "1"))

    if steps & 1:
        q = it.Q(iso, disk, "d")
        try:
            time.sleep(5)
            for _ in range(8):
                q.cmd("sendkey ret")
                time.sleep(2.4)
            time.sleep(30)
            q.shot(f"{prefix}-01-installed.png")
        finally:
            q.close()

    q = it.Q(iso, disk, "c")
    try:
        time.sleep(5)
        q.cmd("sendkey ret")
        time.sleep(32)
        q.shot(f"{prefix}-02-oobe1.png")
        for i in range(3):
            q.cmd("sendkey ret")
            time.sleep(3.0)
        q.shot(f"{prefix}-03-oobe4.png")
        q.cmd("sendkey ret")
        time.sleep(3.0)
        q.shot(f"{prefix}-04-account.png")
        q.cmd("sendkey ret")
        time.sleep(1.5)
        keys(q, ["p", "a", "s", "s"])
        time.sleep(1.2)
        q.cmd("sendkey ret")
        time.sleep(1.5)
        keys(q, ["p", "a", "s", "s"])
        time.sleep(1.0)
        q.shot(f"{prefix}-05-filled.png")
        q.cmd("sendkey ret")
        time.sleep(4.0)
        q.shot(f"{prefix}-06-login.png")
        keys(q, ["p", "a", "s", "s"])
        time.sleep(0.6)
        q.cmd("sendkey ret")
        time.sleep(5.0)
        q.shot(f"{prefix}-07-desktop.png")
    finally:
        q.close()


if __name__ == "__main__":
    main()
