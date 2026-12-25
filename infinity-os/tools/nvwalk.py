#!/usr/bin/env python3
"""Drive a running QEMU monitor over telnet: screendumps and keystrokes.

  nvwalk.py PORT shot:build/a.ppm sleep:3 key:ret type:hello
"""
import os
import socket
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qshot import ppm_to_png  # noqa: E402

SPECIAL = {
    "ret": "ret",
    "tab": "tab",
    "spc": "spc",
    "esc": "esc",
    "up": "up",
    "down": "down",
    "left": "left",
    "right": "right",
    "bksp": "backspace",
    "del": "delete",
}


STATE = {"mx": 640, "my": 512}


class Mon:
    def __init__(self, port):
        self.s = socket.create_connection(("127.0.0.1", port), timeout=10)
        time.sleep(0.2)
        self._drain()

    def _drain(self, t=0.25):
        self.s.settimeout(t)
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
        return self._drain()


def main():
    port = int(sys.argv[1])
    m = Mon(port)
    for step in sys.argv[2:]:
        kind, _, arg = step.partition(":")
        if kind == "sleep":
            time.sleep(float(arg))
        elif kind == "shot":
            ppm = arg if arg.endswith(".ppm") else arg + ".ppm"
            m.cmd("screendump " + os.path.abspath(ppm), 0.6)
            png = ppm[:-4] + ".png"
            ppm_to_png(ppm, png)
            os.unlink(ppm)
            print("shot", png)
        elif kind == "key":
            seq = SPECIAL.get(arg, arg)
            m.cmd("sendkey " + seq, 0.25)
        elif kind == "type":
            for ch in arg:
                if ch == " ":
                    m.cmd("sendkey spc", 0.16)
                elif ch.isupper():
                    m.cmd("sendkey shift-" + ch.lower(), 0.16)
                else:
                    m.cmd("sendkey " + ch, 0.16)
        elif kind == "click":
            # the guest only sees relative motion, so walk the cursor over in
            # small steps from the position we last drove it to
            tx, _, ty = arg.partition(",")
            tx, ty = int(tx), int(ty)
            for _ in range(24):
                dx = max(-40, min(40, tx - STATE["mx"]))
                dy = max(-40, min(40, ty - STATE["my"]))
                if dx == 0 and dy == 0:
                    break
                m.cmd("mouse_move %d %d" % (dx, dy), 0.05)
                STATE["mx"] += dx
                STATE["my"] += dy
            m.cmd("mouse_button 1", 0.08)
            m.cmd("mouse_button 0", 0.15)
        elif kind == "waitlog":
            path, _, pat = arg.partition("=")
            for _ in range(600):
                try:
                    with open(path, "rb") as f:
                        if pat.encode() in f.read():
                            break
                except OSError:
                    pass
                time.sleep(0.2)
        elif kind == "cmd":
            print(m.cmd(arg, 0.5))
    m.s.close()


if __name__ == "__main__":
    main()
