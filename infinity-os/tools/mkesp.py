#!/usr/bin/env python3
"""Build an EFI system partition image (FAT16) from a directory tree.

  python3 mkesp.py <out.img> <srcdir>
"""
import os
import subprocess
import sys


def main():
    out, src = sys.argv[1], sys.argv[2]
    size_kb = 8192
    with open(out, "wb") as f:
        f.truncate(size_kb * 1024)
    subprocess.run(["mformat", "-i", out, "-F", "::"], check=True)
    for root, _dirs, files in os.walk(src):
        rel = os.path.relpath(root, src).replace(os.sep, "/")
        if rel != ".":
            parts = rel.split("/")
            for i in range(1, len(parts) + 1):
                d = "::/" + "/".join(parts[:i])
                subprocess.run(["mmd", "-i", out, d],
                               stderr=subprocess.DEVNULL, check=False)
        for name in files:
            local = os.path.join(root, name)
            dest = "::/" + (name if rel == "." else rel + "/" + name)
            subprocess.run(["mcopy", "-i", out, local, dest], check=True)
    print(f"{out}: {os.path.getsize(out) // 1024} KiB EFI system partition")


if __name__ == "__main__":
    main()
