#!/usr/bin/env python3
"""Build a FAT16 image from a directory tree (no external tools).

  python3 fatgen.py <out.img> <srcdir> [size_kb]
"""
import os
import struct
import sys

SECTOR = 512
SPC = 8          # sectors per cluster (4 KiB)
RESERVED = 1
NUM_FATS = 2
ROOT_ENTRIES = 512
ROOT_SECTORS = ROOT_ENTRIES * 32 // SECTOR

ATTR_DIR = 0x10
ATTR_ARCHIVE = 0x20


def sfn(name, is_dir):
    base, _, ext = name.partition(".")
    base = "".join(c for c in base.upper() if c.isalnum() or c in "-_")[:8] or "X"
    ext = "".join(c for c in ext.upper() if c.isalnum())[:3]
    return (base.ljust(8) + ext.ljust(3)).encode("ascii")


class Fat16:
    def __init__(self, size_kb):
        self.total = size_kb * 2
        fat_sectors = 1
        while True:
            data_start = RESERVED + NUM_FATS * fat_sectors + ROOT_SECTORS
            clusters = (self.total - data_start) // SPC
            need = (clusters + 2 + 255) // 256
            if need == fat_sectors:
                break
            fat_sectors = need
        self.fat_sectors = fat_sectors
        self.data_start = RESERVED + NUM_FATS * fat_sectors + ROOT_SECTORS
        self.nclusters = (self.total - self.data_start) // SPC
        if self.nclusters + 2 > fat_sectors * (SECTOR // 2):
            raise SystemExit("FAT too small for the cluster count")
        self.img = bytearray(self.total * SECTOR)
        self.fat = [0] * (self.nclusters + 2)
        self.fat[0] = 0xFFF8
        self.fat[1] = 0xFFFF
        self.next_free = 2
        self.root = []          # list of (name, attr, first_cluster, size)
        self.dirs = {}          # path -> list of entries

    # ---- cluster helpers
    def alloc_chain(self, nbytes):
        if nbytes <= 0:
            return 0, []
        need = (nbytes + SPC * SECTOR - 1) // (SPC * SECTOR)
        first = self.next_free
        chain = list(range(first, first + need))
        for i, c in enumerate(chain):
            self.fat[c] = chain[i + 1] if i + 1 < len(chain) else 0xFFFF
        self.next_free += need
        if self.next_free > self.nclusters + 1:
            raise SystemExit("ESP image is too small")
        return first, chain

    def write_clusters(self, chain, data):
        per = SPC * SECTOR
        for i, c in enumerate(chain):
            off = (self.data_start + (c - 2) * SPC) * SECTOR
            chunk = data[i * per:(i + 1) * per]
            self.img[off:off + len(chunk)] = chunk

    # ---- directory helpers
    def entry(self, name, attr, cluster, size):
        e = bytearray(32)
        e[0:11] = sfn(name.split(".")[0] + ("." + name.split(".")[1] if "." in name else ""), attr == ATTR_DIR)
        e[11] = attr
        struct.pack_into("<H", e, 26, cluster)
        struct.pack_into("<I", e, 28, size)
        return bytes(e)

    def add_dir(self, path):
        if path in self.dirs:
            return
        self.dirs[path] = []

    def add_file(self, path, data):
        d, _, name = path.rpartition("/")
        d = d or ""
        self.add_dir(d)
        cluster, chain = self.alloc_chain(len(data))
        self.write_clusters(chain, data)
        self.dirs[d].append((name, ATTR_ARCHIVE, cluster, len(data)))

    def add_subdir(self, path):
        d, _, name = path.rpartition("/")
        d = d or ""
        self.add_dir(d)
        self.add_dir(path)
        self.dirs[d].append((name, ATTR_DIR, 0, 0))

    def _dir_bytes(self, path, own_cluster, parent_cluster):
        out = bytearray()
        dot = bytearray(32)
        dot[0:11] = b".          "
        dot[11] = ATTR_DIR
        struct.pack_into("<H", dot, 26, own_cluster)
        out += dot
        dotdot = bytearray(32)
        dotdot[0:11] = b"..         "
        dotdot[11] = ATTR_DIR
        struct.pack_into("<H", dotdot, 26, parent_cluster)
        out += dotdot
        for (name, attr, cluster, size) in self.dirs[path]:
            out += self.entry(name, attr, cluster, size)
        return bytes(out)

    def finish(self):
        # allocate directory clusters bottom-up so dot entries can point at them
        pending = sorted([p for p in self.dirs if p], key=lambda p: -p.count("/"))
        clusters = {}
        for path in pending:
            size = 64 + 32 * len(self.dirs[path])
            cluster, chain = self.alloc_chain(size)
            clusters[path] = (cluster, chain)
            parent = path.rpartition("/")[0]
            for i, (name, attr, c, sizev) in enumerate(self.dirs[path.rpartition("/")[0] or ""]):
                pass
            # patch the parent's entry for this directory with its cluster
            par = path.rpartition("/")[0] or ""
            self.dirs[par] = [(n, a, clusters[path][0] if (a == ATTR_DIR and n.upper() == path.rpartition("/")[2].upper()) else c, s)
                              for (n, a, c, s) in self.dirs[par]]

        for path in pending:
            cluster, chain = clusters[path]
            par = path.rpartition("/")[0] or ""
            parent_cluster = clusters[par][0] if par in clusters else 0
            self.write_clusters(chain, self._dir_bytes(path, cluster, parent_cluster))

        root = bytearray()
        root += b"\x00" * 0
        for (name, attr, cluster, size) in self.dirs.get("", []):
            root += self.entry(name, attr, cluster, size)
        root_off = (RESERVED + NUM_FATS * self.fat_sectors) * SECTOR
        self.img[root_off:root_off + len(root)] = root

        fat_bytes = bytearray(self.fat_sectors * SECTOR)
        for i, v in enumerate(self.fat):
            struct.pack_into("<H", fat_bytes, i * 2, v)
        for k in range(NUM_FATS):
            off = (RESERVED + k * self.fat_sectors) * SECTOR
            self.img[off:off + len(fat_bytes)] = fat_bytes

        bs = bytearray(SECTOR)
        bs[0:3] = b"\xEB\x3C\x90"
        bs[3:11] = b"INFINITY"
        struct.pack_into("<H", bs, 11, SECTOR)
        bs[13] = SPC
        struct.pack_into("<H", bs, 14, RESERVED)
        bs[16] = NUM_FATS
        struct.pack_into("<H", bs, 17, ROOT_ENTRIES)
        struct.pack_into("<H", bs, 19, self.total if self.total < 0x10000 else 0)
        bs[21] = 0xF8
        struct.pack_into("<H", bs, 22, self.fat_sectors)
        struct.pack_into("<I", bs, 32, self.total)
        struct.pack_into("<H", bs, 24, 63)
        struct.pack_into("<H", bs, 26, 255)
        bs[36] = 0x80
        bs[38] = 0x29
        struct.pack_into("<I", bs, 39, 0x12345678)
        bs[43:54] = b"INFINITYOS "
        bs[54:62] = b"FAT16   "
        bs[510] = 0x55
        bs[511] = 0xAA
        self.img[0:SECTOR] = bs
        return bytes(self.img)


def main():
    out, src = sys.argv[1], sys.argv[2]
    size_kb = int(sys.argv[3]) if len(sys.argv) > 3 else 8192
    fs = Fat16(size_kb)
    dirs = set()
    files = []
    for root, _dirs, names in os.walk(src):
        rel = os.path.relpath(root, src).replace(os.sep, "/")
        rel = "" if rel == "." else rel
        if rel:
            dirs.add(rel)
        for n in names:
            files.append((rel, n, os.path.join(root, n)))
    for d in sorted(dirs, key=lambda p: p.count("/")):
        fs.add_subdir(d)
    for rel, name, path in files:
        with open(path, "rb") as f:
            data = f.read()
        fs.add_file((rel + "/" + name) if rel else name, data)
    img = fs.finish()
    with open(out, "wb") as f:
        f.write(img)
    print(f"{out}: {len(img) // 1024} KiB FAT16 ESP, {len(files)} files")


if __name__ == "__main__":
    main()
