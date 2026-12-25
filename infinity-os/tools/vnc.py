#!/usr/bin/env python3
"""Drive a VMware VM through its VNC channel: send keys, grab the framebuffer.

  vnc.py PORT shot:out.png sleep:2 key:Return type:hello
"""
import os
import socket
import struct
import sys
import time
import zlib

KEYSYM = {
    " ": 0x20,
    "Return": 0xFF0D,
    "Tab": 0xFF09,
    "BackSpace": 0xFF08,
    "Escape": 0xFF1B,
    "Delete": 0xFFFF,
    "Up": 0xFF52,
    "Down": 0xFF54,
    "Left": 0xFF51,
    "Right": 0xFF53,
    "Control_L": 0xFFE3,
    "Shift_L": 0xFFE1,
    "Alt_L": 0xFFE9,
}
for _f in range(1, 13):
    KEYSYM["F%d" % _f] = 0xFFBE + (_f - 1)
for _c in "abcdefghijklmnopqrstuvwxyz":
    KEYSYM[_c] = ord(_c)
for _c in "0123456789":
    KEYSYM[_c] = ord(_c)


def keysym(ch):
    if ch in KEYSYM:
        return KEYSYM[ch]
    if ch.isupper():
        return ord(ch)  # X11 keysym for uppercase is the ASCII value
    return ord(ch)


class VNC:
    def __init__(self, port, host="127.0.0.1"):
        self.s = socket.create_connection((host, port), timeout=15)
        self.s.settimeout(20)
        self.w = self.h = 0
        self._handshake()

    def _recv(self, n):
        buf = b""
        while len(buf) < n:
            d = self.s.recv(n - len(buf))
            if not d:
                raise EOFError("vnc closed")
            buf += d
        return buf

    def _handshake(self):
        ver = self._recv(12)
        self.s.sendall(b"RFB 003.008\n")
        n = self._recv(1)[0]
        types = self._recv(n)
        sys.stderr.write("security types %r\n" % (types,))
        if 1 not in types:
            raise RuntimeError("vnc server wants auth: %r" % (types,))
        self.s.sendall(bytes([1]))
        # security type None goes straight to initialisation, no result word
        self.s.sendall(bytes([1]))  # shared
        a, b = struct.unpack(">HH", self._recv(4))
        if a == 0 and b == 0:
            # some servers still send the 4-byte security result for type None
            w, h = struct.unpack(">HH", self._recv(4))
        else:
            w, h = a, b
        self._recv(16)  # server pixel format
        nlen = struct.unpack(">I", self._recv(4))[0]
        name = self._recv(nlen)
        sys.stderr.write("server init %dx%d %r\n" % (w, h, name))
        self.w, self.h = w, h
        # ask for 32bpp 0x00RRGGBB so decoding is trivial
        pf = struct.pack(">BBBBHHHBBB", 32, 24, 0, 1, 255, 255, 255, 16, 8, 0)
        self.s.sendall(bytes([0]) + b"\x00\x00\x00" + pf)

    def key(self, name, down=True):
        sym = KEYSYM.get(name)
        if sym is None and len(name) == 1:
            sym = keysym(name)
        if sym is None:
            raise ValueError("unknown key %r" % name)
        self.s.sendall(struct.pack(">BBHI", 4, 1 if down else 0, 0, sym))

    def tap(self, name, hold=0.05):
        parts = name.split("-") if "-" in name and len(name) > 2 else [name]
        mods = {"ctrl": "Control_L", "control": "Control_L", "shift": "Shift_L", "alt": "Alt_L"}
        held = []
        if len(parts) > 1:
            for p in parts[:-1]:
                m = mods.get(p.lower())
                if not m:
                    raise ValueError("unknown modifier %r" % p)
                self.key(m, True)
                held.append(m)
            name = parts[-1]
        self.key(name, True)
        time.sleep(hold)
        self.key(name, False)
        for m in reversed(held):
            self.key(m, False)
        time.sleep(0.08)

    def typestr(self, text, per=0.14):
        for ch in text:
            shift = ch.isupper()
            if shift:
                self.key("Shift_L", True)
            self.tap(ch.lower() if shift else ch, 0.04)
            if shift:
                self.key("Shift_L", False)
            time.sleep(per)

    def frame(self):
        self.s.sendall(struct.pack(">BBHHHH", 3, 0, 0, 0, self.w, self.h))
        px = bytearray(self.w * self.h * 4)
        got = 0
        while got < self.w * self.h:
            t = self._recv(1)[0]
            if t == 0:
                self._recv(1)
                n = struct.unpack(">H", self._recv(2))[0]
                for _ in range(n):
                    x, y, w, h, enc = struct.unpack(">HHHHi", self._recv(12))
                    if enc != 0:
                        raise RuntimeError("encoding %d unsupported" % enc)
                    data = self._recv(w * h * 4)
                    for row in range(h):
                        off = ((y + row) * self.w + x) * 4
                        px[off : off + w * 4] = data[row * w * 4 : (row + 1) * w * 4]
                    got += w * h
            elif t == 1:  # set colour map
                self._recv(3)
                n = struct.unpack(">H", self._recv(2))[0]
                self._recv(n * 6)
            elif t == 2:  # bell
                pass
            elif t == 3:  # server cut text
                self._recv(3)
                n = struct.unpack(">I", self._recv(4))[0]
                self._recv(n)
            else:
                raise RuntimeError("unknown server message %d" % t)
        return px

    def save_png(self, path, px):
        raw = bytearray()
        for y in range(self.h):
            raw.append(0)
            row = px[y * self.w * 4 : (y + 1) * self.w * 4]
            raw += row

        def chunk(tag, data):
            return (
                struct.pack(">I", len(data))
                + tag
                + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
            )

        png = b"\x89PNG\r\n\x1a\n"
        png += chunk(b"IHDR", struct.pack(">IIBBBBB", self.w, self.h, 8, 2, 0, 0, 0))
        png += chunk(b"IDAT", zlib.compress(bytes(raw), 6))
        png += chunk(b"IEND", b"")
        with open(path, "wb") as f:
            f.write(png)


def main():
    port = int(sys.argv[1])
    v = VNC(port)
    ended = False
    for step in sys.argv[2:]:
        kind, _, arg = step.partition(":")
        if kind == "sleep":
            time.sleep(float(arg))
        elif kind == "shot":
            try:
                time.sleep(0.4)
                px = v.frame()
                path = arg if arg.endswith(".png") else arg + ".png"
                v.save_png(path, px)
                print("shot", path, v.w, v.h)
            except Exception as e:
                print("shot failed:", e)
        elif kind == "fbreq":
            v.s.sendall(struct.pack(">BBHHHH", 3, 0, 0, 0, v.w, v.h))
        elif kind == "key":
            v.tap(arg)
        elif kind == "type":
            v.typestr(arg)
        elif kind == "kill":
            ended = True
    v.s.close()
    _ = ended


if __name__ == "__main__":
    main()
