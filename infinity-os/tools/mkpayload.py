#!/usr/bin/env python3
"""Pack the runtime assets (font atlases today, more later) into one payload
blob that the kernel reads from the boot disc through its own ATAPI driver.

Layout:
    char  magic[4] = "IPAY"
    u32   version
    u32   count
    count * { char name[24]; u32 offset; u32 size }

Usage: mkpayload.py <out.bin> <name>=<file> ...
"""
import struct
import sys

MAGIC = b"IPAY"


def build(out, items):
    header_len = 12 + 32 * len(items)
    blobs = []
    offsets = []
    off = header_len
    for name, path in items:
        with open(path, "rb") as f:
            data = f.read()
        offsets.append(off)
        blobs.append(data)
        off += len(data)

    head = bytearray()
    head += MAGIC
    head += struct.pack("<I", 1)
    head += struct.pack("<I", len(items))
    for (name, _), data, o in zip(items, blobs, offsets):
        nb = name.encode()[:23]
        head += nb.ljust(24, b"\x00")
        head += struct.pack("<I", o)
        head += struct.pack("<I", len(data))
    with open(out, "wb") as f:
        f.write(bytes(head))
        for b in blobs:
            f.write(b)
    print(f"{out}: {len(items)} assets, {off} bytes")


if __name__ == "__main__":
    out = sys.argv[1]
    items = []
    for arg in sys.argv[2:]:
        name, path = arg.split("=", 1)
        items.append((name, path))
    build(out, items)
