#!/usr/bin/env python3
"""Take a sequence of screenshots from a headless QEMU run.

Usage: qseq.py <iso> <out-prefix> t1 t2 t3 ...
"""
import os
import socket
import subprocess
import sys
import tempfile
import time

from qshot import QEMU, ppm_to_png


def mon(path, cmd, wait=0.4):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(5)
    s.connect(path)
    time.sleep(0.15)
    try:
        s.recv(65536)
    except Exception:
        pass
    s.sendall((cmd + "\n").encode())
    time.sleep(wait)
    try:
        s.recv(65536)
    except Exception:
        pass
    s.close()


def main():
    iso = os.path.abspath(sys.argv[1])
    prefix = sys.argv[2]
    times = [float(t) for t in sys.argv[3:]] or [8.0]
    sock = os.path.join(tempfile.gettempdir(), "infinity-seq.sock")
    try:
        os.unlink(sock)
    except OSError:
        pass
    args = [
        QEMU, "-machine", "pc", "-m", "512", "-smp", "2",
        "-cdrom", iso, "-boot", "d", "-display", "none", "-vga", "std",
        "-monitor", f"unix:{sock},server,nowait", "-net", "none", "-no-reboot",
    ]
    args += os.environ.get("QEMU_EXTRA", "").split()
    ser = os.environ.get("SAVE_SERIAL")
    if ser:
        args[args.index("-display"):args.index("-display") + 2] = []
        args += ["-display", "none", "-serial", "stdio"]
        outf = open(ser, "wb")
        proc = subprocess.Popen(args, stdout=outf, stderr=outf)
    else:
        proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    t0 = time.time()
    try:
        for i, t in enumerate(times):
            while time.time() - t0 < t:
                time.sleep(0.05)
            if os.environ.get("SEND_RET") and i == 0:
                mon(sock, "sendkey ret", 0.8)
            ppm = os.path.join(tempfile.gettempdir(), f"seq{i}.ppm")
            for p in (ppm,):
                try:
                    os.unlink(p)
                except OSError:
                    pass
            mon(sock, f"screendump {ppm}")
            for _ in range(30):
                if os.path.exists(ppm) and os.path.getsize(ppm) > 1000:
                    break
                time.sleep(0.05)
            out = f"{prefix}-{i}.png"
            ppm_to_png(ppm, out)
            print("saved", out, f"t={t}")
    finally:
        proc.kill()
        proc.wait()


if __name__ == "__main__":
    main()
