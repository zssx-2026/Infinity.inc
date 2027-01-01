#!/usr/bin/env python3
"""Run the acceptance VM directly on Windows, no WSL needed.

  qdriver.py <qemu_dir> install <iso> <disk> <port> <log>
  qdriver.py <qemu_dir> boot <disk> <port> <log> <seconds> <steps...>

Steps use the nvwalk syntax: sleep:3 key:ret type:hello waitlog=file=text shot:out
"""
import os
import socket
import subprocess
import sys
import time

SPECIAL = {"ret": "ret", "tab": "tab", "spc": "spc", "esc": "esc", "up": "up",
           "down": "down", "left": "left", "right": "right", "bksp": "backspace",
           "del": "delete"}


STATE = {"mx": 640, "my": 512}


class Mon:
    def __init__(self, port):
        self.s = socket.create_connection(("127.0.0.1", port), timeout=10)
        self.s.settimeout(2)
        time.sleep(0.3)
        self.drain()

    def drain(self, wait=0.3):
        time.sleep(wait)
        buf = b""
        try:
            while True:
                d = self.s.recv(65536)
                if not d:
                    break
                buf += d
        except Exception:
            pass
        return buf

    def cmd(self, line, wait=0.3):
        self.s.sendall((line + "\n").encode())
        time.sleep(wait)
        return self.drain()


def run_step(m, step):
    kind, _, arg = step.partition(":")
    if kind == "sleep":
        time.sleep(float(arg))
    elif kind == "key":
        m.cmd("sendkey " + SPECIAL.get(arg, arg), 0.25)
    elif kind == "type":
        for ch in arg:
            if ch == " ":
                m.cmd("sendkey spc", 0.16)
            elif ch.isupper():
                m.cmd("sendkey shift-" + ch.lower(), 0.16)
            else:
                m.cmd("sendkey " + {"-": "minus", ".": "dot", ",": "comma"}.get(ch, ch), 0.16)
    elif kind == "click":
        tx, _, ty = arg.partition(",")
        tx, ty = int(tx), int(ty)
        for _ in range(40):
            dx = max(-40, min(40, tx - STATE["mx"]))
            dy = max(-40, min(40, ty - STATE["my"]))
            if dx == 0 and dy == 0:
                break
            m.cmd("mouse_move %d %d" % (dx, dy), 0.05)
            STATE["mx"] += dx
            STATE["my"] += dy
        m.cmd("mouse_button 1", 0.08)
        m.cmd("mouse_button 0", 0.15)
    elif kind == "shot":
        ppm = os.path.abspath(arg if arg.endswith(".ppm") else arg + ".ppm")
        m.cmd("screendump " + ppm, 0.6)
        try:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            from qshot import ppm_to_png
            ppm_to_png(ppm, ppm[:-4] + ".png")
            print("shot", ppm[:-4] + ".png")
        except Exception as e:
            print("shot failed:", e)
    elif kind == "waitlog":
        path, _, pat = arg.partition("=")
        for _ in range(600):
            try:
                with open(path, "rb") as f:
                    if pat.encode() in f.read():
                        return
            except OSError:
                pass
            time.sleep(0.2)
    else:
        print("unknown step", step)


def launch(qemu_dir, disk, port, log, boot=None, iso=None):
    fw = os.path.join(qemu_dir, "share", "edk2-x86_64-code.fd")
    qemu = os.path.join(qemu_dir, "qemu-system-x86_64.exe")
    varsf = os.path.join(os.path.dirname(disk) or ".", "vars.fd")
    if not os.path.exists(varsf):
        with open(varsf, "wb") as f:
            f.write(b"\0" * (528 * 1024))
    if os.path.exists(log):
        os.remove(log)
    args = [qemu, "-L", os.path.join(qemu_dir, "share"), "-machine", "q35", "-m", "1024", "-smp", "2",
            "-drive", "if=pflash,format=raw,readonly=on,file=" + fw.replace("\\", "/"),
            "-drive", "if=pflash,format=raw,file=" + varsf.replace("\\", "/"),
            "-drive", "file=" + disk.replace("\\", "/") + ",if=none,id=d0,format=" + ("raw" if disk.endswith(".raw") else "qcow2"),
            "-device", "nvme,drive=d0,serial=INFINITY",
            "-nic", "none", "-vga", "none", "-device", "VGA,romfile=", "-serial", "file:" + log.replace("\\", "/"), "-display", "none",
            "-monitor", "telnet:127.0.0.1:%d,server,nowait" % port]
    if iso:
        args += ["-cdrom", iso.replace("\\", "/"), "-boot", "d"]
    if os.environ.get("QDBG"):
        args += ["-d", os.environ["QDBG"], "-D", os.path.join(os.path.dirname(disk), "qlog.txt")]
    return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=open(os.path.join(os.path.dirname(disk), "qemu_err.txt"), "wb"))


def main():
    qemu_dir, mode = sys.argv[1], sys.argv[2]
    if mode == "install":
        iso, disk, port, log = sys.argv[3], sys.argv[4], int(sys.argv[5]), sys.argv[6]
        if not os.path.exists(disk):
            with open(disk, "wb") as f:
                f.truncate(16 * 1024 * 1024 * 1024)
        p = launch(qemu_dir, disk, port, log, iso=iso)
        time.sleep(26)
        m = Mon(port)
        for st in ["key:ret", "sleep:2", "key:ret", "sleep:45"]:
            run_step(m, st)
        p.kill()
    elif mode == "boot":
        disk, port, log = sys.argv[3], int(sys.argv[4]), sys.argv[5]
        wait = float(sys.argv[6])
        p = launch(qemu_dir, disk, port, log)
        time.sleep(wait)
        m = Mon(port)
        for st in sys.argv[7:]:
            run_step(m, st)
        p.kill()
    else:
        raise SystemExit("unknown mode " + mode)


if __name__ == "__main__":
    main()
