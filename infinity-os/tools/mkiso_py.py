#!/usr/bin/env python3
"""Build the Windows-media-style bootable ISO with pycdlib (no WSL tooling).

  mkiso_py.py <efi_loader> <efisys.img> <kernel.bin> <payload.bin> <out.iso>
"""
import io
import os
import sys

import pycdlib


def add(iso, path, data):
    iso_name = "/" + path.upper()
    if "." in os.path.basename(path):
        iso_name += ";1"
    iso.add_fp(io.BytesIO(data), len(data), iso_name, joliet_path="/" + path)


def fix_efi_catalog(path):
    """The firmware only accepts an El Torito entry whose validation entry
    names the EFI platform (0xEF); pycdlib leaves it at 0 (BIOS)."""
    with open(path, "r+b") as f:
        head = f.read(200000)
        sig = head.find(b"EL TORITO SPECIFICATION")
        sec = (sig // 2048) * 2048
        cat = int.from_bytes(head[sec + 0x47:sec + 0x4B], "little")
        f.seek(cat * 2048)
        block = bytearray(f.read(64))
        block[1] = 0xEF
        words = [int.from_bytes(block[i:i + 2], "little") for i in range(0, 32, 2)]
        words[14] = 0
        words[14] = (-sum(words)) & 0xFFFF
        block[28:30] = words[14].to_bytes(2, "little")
        f.seek(cat * 2048)
        f.write(bytes(block))


def main():
    loader, efisys, kernel, payload, out = sys.argv[1:6]
    iso = pycdlib.PyCdlib()
    iso.new(interchange_level=3, joliet=3, vol_ident="INFINITY_2601P1", sys_ident="INFINITY OS")

    for d in ("boot", "efi", "efi/microsoft", "efi/microsoft/boot"):
        iso.add_directory("/" + d.upper(), joliet_path="/" + d)
    add(iso, "boot/BOOTX64.EFI", open(loader, "rb").read())
    add(iso, "boot/efisys.img", open(efisys, "rb").read())
    add(iso, "boot/kernel.bin", open(kernel, "rb").read())
    add(iso, "boot/payload.bin", open(payload, "rb").read())
    add(iso, "efi/microsoft/boot/efisys.bin", open(efisys, "rb").read())

    iso.add_eltorito("/EFI/MICROSOFT/BOOT/EFISYS.BIN;1", efi=True)
    iso.write(out)
    iso.close()
    fix_efi_catalog(out)
    print(out, os.path.getsize(out))


if __name__ == "__main__":
    main()
