#!/usr/bin/env python3
"""Capture a screenshot from a headless QEMU run.

Usage: qshot.py <iso> <out.png> [boot_seconds] [ram_mb]

Boots the ISO in QEMU with the VGA device, waits, grabs one frame through the
QEMU monitor, and writes it as PNG (pure zlib, no PIL needed).
"""
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import zlib

QEMU = "qemu-system-x86_64"


def ppm_to_png(ppm_path, png_path):
    with open(ppm_path, "rb") as f:
        data = f.read()
    # P6\n<w> <h>\n255\n
    fields = []
    idx = 0
    while len(fields) < 4:
        while data[idx : idx + 1].isspace():
            idx += 1
        if data[idx : idx + 1] == b"#":
            while data[idx : idx + 1] not in (b"\n", b""):
                idx += 1
            continue
        start = idx
        while not data[idx : idx + 1].isspace():
            idx += 1
        fields.append(data[start:idx])
    idx += 1
    w, h = int(fields[1]), int(fields[2])
    px = data[idx : idx + w * h * 3]
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        raw += px[y * w * 3 : (y + 1) * w * 3]

    def chunk(tag, payload):
        return (
            struct.pack(">I", len(payload))
            + tag
            + payload
            + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 6))
    png += chunk(b"IEND", b"")
    with open(png_path, "wb") as f:
        f.write(png)


def monitor_cmd(path, cmd, wait=0.6):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(5)
    s.connect(path)
    time.sleep(0.2)
    s.recv(65536)
    s.sendall((cmd + "\n").encode())
    time.sleep(wait)
    try:
        s.recv(65536)
    except Exception:
        pass
    s.close()


def main():
    iso = sys.argv[1]
    out = sys.argv[2]
    boot = float(sys.argv[3]) if len(sys.argv) > 3 else 6.0
    ram = sys.argv[4] if len(sys.argv) > 4 else "512"
    cdrom = os.path.abspath(iso)
    mon = os.path.join(tempfile.gettempdir(), "infinity-mon.sock")
    shot_ppm = os.path.join(tempfile.gettempdir(), "infinity-shot.ppm")
    for p in (mon, shot_ppm):
        try:
            os.unlink(p)
        except OSError:
            pass
    args = [
        QEMU,
        "-machine",
        "pc",
        "-m",
        ram,
        "-smp",
        "2",
        "-cdrom",
        cdrom,
        "-display",
        "none",
        "-vga",
        "std",
        "-monitor",
        f"unix:{mon},server,nowait",
        "-net",
        "none",
        "-no-reboot",
        "-rtc",
        "base=localtime",
    ]
    extra = os.environ.get("QEMU_EXTRA")
    if extra:
        args += extra.split()
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(boot)
        monitor_cmd(mon, f"screendump {shot_ppm}")
        for _ in range(40):
            if os.path.exists(shot_ppm) and os.path.getsize(shot_ppm) > 1000:
                break
            time.sleep(0.1)
        ppm_to_png(shot_ppm, out)
        print(f"saved {out}")
    finally:
        proc.kill()
        proc.wait()


if __name__ == "__main__":
    main()
