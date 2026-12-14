#!/usr/bin/env python3
"""Drive the Infinity installer end to end on a scratch disk.

  python3 install_test.py <iso> <disk.qcow2> <out-prefix>

Phase 1 boots the ISO, presses Enter through the wizard, waits for the install
to finish and grabs a screenshot; phase 2 boots the installed disk.
"""
import os
import socket
import subprocess
import sys
import tempfile
import time

from qshot import QEMU, ppm_to_png


class Q:
    def __init__(self, iso, disk, boot="d"):
        self.sock = os.path.join(tempfile.gettempdir(), "inf-inst.sock")
        try:
            os.unlink(self.sock)
        except OSError:
            pass
        args = [
            QEMU, "-machine", "pc", "-m", "512", "-smp", "2",
            "-drive", f"file={os.path.abspath(disk)},format=qcow2,if=ide,index=0",
            "-cdrom", os.path.abspath(iso), "-boot", boot,
            "-display", "none", "-vga", "std",
            "-monitor", f"unix:{self.sock},server,nowait", "-net", "none", "-no-reboot",
        ]
        ser = os.environ.get("SAVE_SERIAL")
        if ser:
            args += ["-serial", "file:" + ser]
        self.p = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(2)

    def cmd(self, c, wait=0.3):
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(5)
        s.connect(self.sock)
        time.sleep(0.1)
        try:
            s.recv(65536)
        except Exception:
            pass
        s.sendall((c + "\n").encode())
        time.sleep(wait)
        try:
            s.recv(65536)
        except Exception:
            pass
        s.close()

    def shot(self, path):
        ppm = os.path.join(tempfile.gettempdir(), "inf-shot.ppm")
        try:
            os.unlink(ppm)
        except OSError:
            pass
        self.cmd(f"screendump {ppm}", 0.8)
        for _ in range(40):
            if os.path.exists(ppm) and os.path.getsize(ppm) > 1000:
                break
            time.sleep(0.1)
        ppm_to_png(ppm, path)
        print("saved", path)

    def close(self):
        self.p.kill()
        self.p.wait()


def main():
    iso, disk, prefix = sys.argv[1], sys.argv[2], sys.argv[3]
    q = Q(iso, disk, "d")
    try:
        time.sleep(5)
        q.shot(f"{prefix}-01-disk.png")
        for i in range(8):
            q.cmd("sendkey ret")
            time.sleep(2.4)
        time.sleep(25)
        q.shot(f"{prefix}-02-progress.png")
        time.sleep(10)
        q.shot(f"{prefix}-02b-progress.png")
    finally:
        q.close()

    q = Q(iso, disk, "c")
    try:
        time.sleep(5)
        q.cmd("sendkey ret")
        time.sleep(30)
        q.shot(f"{prefix}-03-booted.png")
    finally:
        q.close()


if __name__ == "__main__":
    main()
