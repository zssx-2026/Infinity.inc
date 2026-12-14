#!/usr/bin/env python3
"""Generate bitmap font atlases for Infinity OS.

Usage: genfont.py <pixel-size> <output-file>

Charset comes from tools/charset.txt (UTF-8, one char per code point set).
Latin glyphs use DejaVu Sans, CJK glyphs use Noto Sans CJK SC when present.
"""
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

LATIN_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
]
CJK_FAMILIES = ["Noto Sans CJK SC", "Noto Sans SC", "Noto Sans CJK JP", "WenQuanYi Zen Hei"]


def fc_match(family):
    try:
        out = subprocess.check_output(
            ["fc-match", "-f", "%{file}\n%{index}", family], text=True, timeout=10
        ).splitlines()
        path, index = out[0], int(out[1]) if len(out) > 1 else 0
        if path and "dejavu" not in path.lower():
            return path, index
    except Exception:
        pass
    return None, 0


def pick_fonts():
    latin = None
    for c in LATIN_CANDIDATES:
        try:
            ImageFont.truetype(c, 12)
            latin = c
            break
        except Exception:
            continue
    if latin is None:
        latin = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    cjk_path, cjk_index = None, 0
    for fam in CJK_FAMILIES:
        p, i = fc_match(fam)
        if p:
            cjk_path, cjk_index = p, i
            break
    return latin, cjk_path, cjk_index


def load_charset(path):
    chars = []
    seen = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            for ch in line.rstrip("\n"):
                cp = ord(ch)
                if cp < 0x20 or cp in seen:
                    continue
                seen.add(cp)
                chars.append(cp)
    return sorted(chars)


def main():
    size = int(sys.argv[1])
    out = sys.argv[2]
    latin_p, cjk_p, cjk_i = pick_fonts()
    latin = ImageFont.truetype(latin_p, size)
    cjk = None
    if cjk_p:
        try:
            cjk = ImageFont.truetype(cjk_p, size, index=cjk_i)
        except Exception:
            cjk = ImageFont.truetype(cjk_p, size)

    la, ld = latin.getmetrics()
    if cjk is not None:
        ca, cd = cjk.getmetrics()
        ascent = max(la, ca)
        descent = max(ld, cd)
    else:
        ascent, descent = la, ld
    line_h = ascent + descent + max(1, size // 8)

    cps = load_charset("tools/charset.txt")
    entries = []
    blob = bytearray()
    h = line_h + 4
    for cp in cps:
        ch = chr(cp)
        font = latin if cp < 0x2E80 or cjk is None else cjk
        w_probe = max(int(font.getlength(ch)) + 4, 4)
        img = Image.new("L", (w_probe + 8, h + 8), 0)
        d = ImageDraw.Draw(img)
        try:
            d.text((4, 2 + ascent), ch, font=font, fill=255, anchor="ls")
        except Exception:
            continue
        bbox = img.getbbox()
        adv = int(round(font.getlength(ch)))
        if bbox is None:
            entries.append((cp, 0, 0, 0, 0, adv, len(blob)))
            continue
        x0, y0, x1, y1 = bbox
        gw, gh = x1 - x0, y1 - y0
        crop = img.crop((x0, y0, x1, y1))
        px = crop.load()
        for y in range(gh):
            for x in range(gw):
                blob.append(px[x, y])
        bx = x0 - 4
        by = ascent - (y0 - 2)
        entries.append((cp, gw, gh, bx, by, adv, len(blob) - gw * gh))

    with open(out, "wb") as f:
        f.write(b"IFON")
        f.write((1).to_bytes(4, "little"))
        f.write(size.to_bytes(4, "little"))
        f.write(line_h.to_bytes(4, "little"))
        f.write(ascent.to_bytes(4, "little"))
        f.write(len(entries).to_bytes(4, "little"))
        for cp, gw, gh, bx, by, adv, off in entries:
            for v in (cp, gw, gh, bx, by, adv, off):
                f.write((v & 0xFFFFFFFF).to_bytes(4, "little"))
        f.write(bytes(blob))
    print(f"{out}: {len(entries)} glyphs, {len(blob)} px, size {size}, line {line_h}")


if __name__ == "__main__":
    main()
