#!/usr/bin/env python3
"""Collect every character used in the kernel sources into tools/charset.txt."""
import glob
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASCII = "".join(chr(c) for c in range(0x20, 0x7F))

chars = set(ASCII)
extra = "·×—–…°±∞→←↑↓↔•▶◀▲▼■□●○◆◇✓✔✕⚠"
chars.update(extra)

paths = (
    glob.glob(os.path.join(ROOT, "src", "*.c"))
    + glob.glob(os.path.join(ROOT, "src", "*.h"))
    + glob.glob(os.path.join(ROOT, "include", "*.h"))
)
for path in paths:
    with open(path, encoding="utf-8", errors="ignore") as f:
        for ch in f.read():
            if ord(ch) >= 0x80:
                chars.add(ch)

out = os.path.join(ROOT, "tools", "charset.txt")
with open(out, "w", encoding="utf-8") as f:
    f.write("".join(sorted(chars, key=ord)))
print(f"{out}: {len(chars)} characters from {len(paths)} files")
