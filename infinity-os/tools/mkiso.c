/* mkiso - Infinity OS bootable ISO builder (ISO9660 + El Torito, UEFI or BIOS).
 * usage: mkiso <stage1|-> <stage2> <kernel> <payload> <esp.img|-> <out.iso>
 * The UEFI path embeds the FAT ESP verbatim as the El Torito EFI image, and the
 * ISO itself carries a real ISO9660 tree (EFI/BOOT/BOOTX64.EFI, KERNEL.BIN,
 * PAYLOAD.BIN) so firmware and hypervisors present the medium as valid media. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

#define SEC 2048
#define LBA_PVD 16
#define LBA_BOOTREC 17
#define LBA_TERM 18
#define LBA_CATALOG 19
#define LBA_PATH_L 20
#define LBA_PATH_M 21
#define LBA_ROOTDIR 22
#define LBA_EFIDIR 23
#define LBA_BOOTDIR 24
#define LBA_BOOTIMG 32
#define LBA_PAYLOAD 64
#define LBA_EFIFILE 96
#define LBA_ESP 2048

static uint8_t *slurp(const char *p, long *len)
{
    FILE *f = fopen(p, "rb");
    if (!f)
    {
        fprintf(stderr, "mkiso: cannot open %s\n", p);
        exit(1);
    }
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *b = malloc(n ? (size_t)n : 1);
    if (n && fread(b, 1, (size_t)n, f) != (size_t)n)
    {
        fprintf(stderr, "mkiso: short read %s\n", p);
        exit(1);
    }
    fclose(f);
    *len = n;
    return b;
}

static void le16(uint8_t *p, uint16_t v)
{
    p[0] = (uint8_t)(v & 0xff);
    p[1] = (uint8_t)(v >> 8);
}
static void be16(uint8_t *p, uint16_t v)
{
    p[0] = (uint8_t)(v >> 8);
    p[1] = (uint8_t)(v & 0xff);
}
static void le32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)(v & 0xff);
    p[1] = (uint8_t)((v >> 8) & 0xff);
    p[2] = (uint8_t)((v >> 16) & 0xff);
    p[3] = (uint8_t)(v >> 24);
}
static void be32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)((v >> 16) & 0xff);
    p[2] = (uint8_t)((v >> 8) & 0xff);
    p[3] = (uint8_t)(v & 0xff);
}
static void both16(uint8_t *p, uint16_t v)
{
    le16(p, v);
    be16(p + 2, v);
}
static void both32(uint8_t *p, uint32_t v)
{
    le32(p, v);
    be32(p + 4, v);
}

/* 2026-01-01 00:00:00 UTC, so the volume looks freshly mastered */
static void rec_date(uint8_t *p)
{
    p[0] = 126; /* 2026 - 1900 */
    p[1] = 1;
    p[2] = 1;
    p[3] = 0;
    p[4] = 0;
    p[5] = 0;
    p[6] = 0;
}

static void vol_date(uint8_t *p)
{
    memcpy(p, "2026010100000000", 16);
    p[16] = 0;
}

static int dir_record(uint8_t *rec, const char *name, int nl, uint32_t lba, uint32_t size,
                      uint8_t flags)
{
    int len = 33 + nl;
    memset(rec, 0, (size_t)len);
    rec[0] = (uint8_t)len;
    both32(rec + 2, lba);
    both32(rec + 10, size);
    rec_date(rec + 18);
    rec[25] = flags;
    both16(rec + 28, 1);
    rec[32] = (uint8_t)nl;
    memcpy(rec + 33, name, (size_t)nl);
    if (len & 1)
        len++;
    return len;
}

static void pvd_str(uint8_t *dst, const char *s, int len)
{
    memset(dst, ' ', (size_t)len);
    int n = (int)strlen(s);
    if (n > len)
        n = len;
    memcpy(dst, s, (size_t)n);
}

static void checksum_entry(uint8_t *val, uint8_t platform, const char *id)
{
    memset(val, 0, 32);
    val[0] = 1;
    val[1] = platform;
    strncpy((char *)val + 4, id, 24);
    uint16_t sum = 0;
    for (int i = 0; i < 32; i += 2)
        sum = (uint16_t)(sum + (val[i] | (val[i + 1] << 8)));
    sum = (uint16_t)(-(int)sum);
    le16(val + 28, sum);
    val[30] = 0x55;
    val[31] = 0xAA;
}

int main(int argc, char **argv)
{
    if (argc < 7)
    {
        fprintf(stderr, "usage: mkiso <stage1|-> <stage2> <kernel> <payload> <esp|-> <out>\n");
        return 1;
    }
    long l1 = 0, l2 = 0, lk = 0, lp = 0, le = 0;
    int bios_boot = strcmp(argv[1], "-") != 0;
    uint8_t *s1 = bios_boot ? slurp(argv[1], &l1) : NULL;
    uint8_t *s2 = slurp(argv[2], &l2);
    uint8_t *kern = slurp(argv[3], &lk);
    uint8_t *pay = slurp(argv[4], &lp);
    uint8_t *esp = strcmp(argv[5], "-") ? slurp(argv[5], &le) : NULL;
    long lf = 0;
    uint8_t *efi_file = (argc > 7 && strcmp(argv[7], "-")) ? slurp(argv[7], &lf) : NULL;

    if (l1 > 512)
    {
        fprintf(stderr, "mkiso: stage1 over 512 bytes\n");
        return 1;
    }

    long boot_len = 512 + 2048 + lk;
    long boot_secs = (boot_len + 511) / 512;
    long img_secs = (boot_len + SEC - 1) / SEC;
    if (bios_boot && boot_len > 65024)
    {
        fprintf(stderr, "mkiso: BIOS boot image %ld over the 65024 window\n", boot_len);
        return 1;
    }
    /* the ESP is wrapped in an MBR so firmware partitions the ramdisk and the
       FAT driver binds to partition 1 (a bare FAT image is not partitioned). */
    long esp_secs = esp ? (le + 511) / 512 : 0;
    long part_off = 0; /* bare FAT image, like the efisys.bin of Windows ISOs */
    uint8_t *esp_wrapped = NULL;
    long esp_wrapped_len = 0;
    if (esp && part_off)
    {
        esp_wrapped_len = (part_off + esp_secs) * 512;
        esp_wrapped = calloc(1, (size_t)esp_wrapped_len);
        memcpy(esp_wrapped + part_off * 512, esp, (size_t)le);
        uint8_t *mbr = esp_wrapped;
        uint8_t *pe = mbr + 446;
        pe[0] = 0x80;
        pe[4] = 0x0E;
        le32(pe + 8, (uint32_t)part_off);
        le32(pe + 12, (uint32_t)esp_secs);
        mbr[510] = 0x55;
        mbr[511] = 0xAA;
        esp_secs = part_off + esp_secs;
    }
    if (esp_secs > 65535)
    {
        fprintf(stderr, "mkiso: ESP %ld sectors over the El Torito limit\n", esp_secs);
        return 1;
    }

    /* the El Torito image sits right after the descriptors so it stays inside
       the low LBAs that firmware reads without extension support */
    long esp_lba = 32;
    long esp_iso_secs = esp ? (esp_secs * 512 + SEC - 1) / SEC : 0;
    long payload_lba = esp_lba + esp_iso_secs + 8;
    long kern_file_lba = payload_lba + (lp + SEC - 1) / SEC + 8;
    long efi_file_lba = kern_file_lba + (lk + SEC - 1) / SEC + 8;
    long iso_sectors = efi_file_lba + (lf + SEC - 1) / SEC + 8;
    long total = iso_sectors;

    uint8_t *buf = calloc((size_t)total, SEC);
    if (!buf)
        return 1;

#define PUT(lba, data, n) memcpy(buf + (size_t)(lba) * SEC, (data), (size_t)(n))
    if (bios_boot)
    {
        uint8_t *bi = calloc((size_t)img_secs, SEC);
        memset(bi, 0, (size_t)img_secs * SEC);
        memcpy(bi, s1, (size_t)(l1 > 512 ? 512 : l1));
        memcpy(bi + 512, s2, (size_t)(l2 > 2048 ? 2048 : l2));
        le32(bi + 512 + 0, (uint32_t)lk);
        le32(bi + 512 + 4, LBA_PAYLOAD);
        le32(bi + 512 + 8, (uint32_t)lp);
        memcpy(bi + 2560, kern, (size_t)lk);
        memcpy(buf + (size_t)LBA_BOOTIMG * SEC, bi, (size_t)img_secs * SEC);
        free(bi);
    }
    PUT(payload_lba, pay, lp);
    if (esp_wrapped)
        PUT(esp_lba, esp_wrapped, esp_wrapped_len);
    else if (esp)
        PUT(esp_lba, esp, le);
    if (efi_file)
        PUT(efi_file_lba, efi_file, lf);
    memcpy(buf + (size_t)kern_file_lba * SEC, kern, (size_t)lk);

    /* ISO hybrid MBR: firmware finds the ESP as a real partition on the disc,
       which is what actually makes a no-emulation UEFI CD boot. */
    if (esp)
    {
        uint8_t *mbr = buf;
        uint8_t *p1 = mbr + 446;
        p1[0] = 0x00;
        p1[4] = 0xEE;
        le32(p1 + 8, 1);
        le32(p1 + 12, (uint32_t)(total - 1 > 0xFFFFFFFF ? 0xFFFFFFFF : total - 1));
        uint8_t *p2 = mbr + 462;
        p2[0] = 0x80;
        p2[4] = 0xEF;
        le32(p2 + 8, (uint32_t)esp_lba * 4);
        le32(p2 + 12, (uint32_t)esp_secs);
        mbr[510] = 0x55;
        mbr[511] = 0xAA;
    }

    /* ---- ISO9660 directory tree ---- */
    uint8_t *root = buf + (size_t)LBA_ROOTDIR * SEC;
    uint8_t *efid = buf + (size_t)LBA_EFIDIR * SEC;
    uint8_t *bootd = buf + (size_t)LBA_BOOTDIR * SEC;
    int off = 0;
    off += dir_record(root + off, "", 1, LBA_ROOTDIR, SEC, 2);
    off += dir_record(root + off, "", 1, LBA_ROOTDIR, SEC, 2); /* placeholder, fixed below */
    root[off - 33] = 1;                                          /* ".." name byte */
    off += dir_record(root + off, "EFI", 3, LBA_EFIDIR, SEC, 2);
    off += dir_record(root + off, "KERNEL.BIN;1", 12, (uint32_t)kern_file_lba, (uint32_t)lk, 0);
    off += dir_record(root + off, "PAYLOAD.BIN;1", 13, (uint32_t)payload_lba, (uint32_t)lp, 0);

    int eoff = 0;
    eoff += dir_record(efid + eoff, "", 1, LBA_EFIDIR, SEC, 2);
    eoff += dir_record(efid + eoff, "", 1, LBA_ROOTDIR, SEC, 2);
    efid[eoff - 33] = 1;
    eoff += dir_record(efid + eoff, "BOOT", 4, LBA_BOOTDIR, SEC, 2);

    int boff = 0;
    boff += dir_record(bootd + boff, "", 1, LBA_BOOTDIR, SEC, 2);
    boff += dir_record(bootd + boff, "", 1, LBA_EFIDIR, SEC, 2);
    bootd[boff - 33] = 1;
    boff += dir_record(bootd + boff, "BOOTX64.EFI;1", 14, (uint32_t)efi_file_lba, (uint32_t)lf, 0);

    /* path tables */
    uint8_t *pl = buf + (size_t)LBA_PATH_L * SEC;
    uint8_t *pm = buf + (size_t)LBA_PATH_M * SEC;
    uint32_t pt_size = 10;
    pl[0] = 1;
    pl[1] = 0;
    le32(pl + 2, LBA_ROOTDIR);
    le16(pl + 6, 1);
    pm[0] = 1;
    pm[1] = 0;
    be32(pm + 2, LBA_ROOTDIR);
    be16(pm + 6, 1);

    /* primary volume descriptor */
    uint8_t *pvd = buf + (size_t)LBA_PVD * SEC;
    pvd[0] = 1;
    memcpy(pvd + 1, "CD001", 5);
    pvd[6] = 1;
    pvd_str(pvd + 8, "INFINITY", 32);
    pvd_str(pvd + 40, "INFINITY_26P1", 32);
    both32(pvd + 80, (uint32_t)iso_sectors);
    both16(pvd + 120, 1);
    both16(pvd + 124, 1);
    both16(pvd + 128, SEC);
    both32(pvd + 132, pt_size);
    le32(pvd + 140, LBA_PATH_L);
    be32(pvd + 148, LBA_PATH_M);
    dir_record(pvd + 156, "", 1, LBA_ROOTDIR, SEC, 2);
    pvd_str(pvd + 190, "INFINITY OS", 128);
    pvd_str(pvd + 318, "INFINITY OS 26P1", 128);
    pvd_str(pvd + 446, "", 128);
    pvd_str(pvd + 574, "", 128);
    vol_date(pvd + 813);
    vol_date(pvd + 830);
    vol_date(pvd + 847);
    vol_date(pvd + 864);
    pvd[881] = 1;

    /* boot record */
    uint8_t *rec = buf + (size_t)LBA_BOOTREC * SEC;
    rec[0] = 0;
    memcpy(rec + 1, "CD001", 5);
    rec[6] = 1;
    memcpy(rec + 7, "EL TORITO SPECIFICATION", 23);
    le32(rec + 71, LBA_CATALOG);

    uint8_t *term = buf + (size_t)LBA_TERM * SEC;
    term[0] = 255;
    memcpy(term + 1, "CD001", 5);
    term[6] = 1;

    /* El Torito catalog: the entry platform and media type must match what the
       firmware expects, exactly as a shipping UEFI ISO lays it out. */
    uint8_t *cat = buf + (size_t)LBA_CATALOG * SEC;
    checksum_entry(cat, bios_boot ? 0x00 : 0xEF, "INFINITY26P1");
    if (bios_boot)
    {
        uint8_t *e1 = cat + 32;
        e1[0] = 0x88;
        e1[1] = 0x00;
        le16(e1 + 2, 0);
        le16(e1 + 6, (uint16_t)boot_secs);
        le32(e1 + 8, LBA_BOOTIMG);
    }
    if (esp)
    {
        uint8_t *e2 = cat + (bios_boot ? 64 : 32);
        e2[0] = 0x88;
        e2[1] = 0x00;
        le16(e2 + 2, 0);
        le16(e2 + 6, (uint16_t)esp_secs);
        le32(e2 + 8, (uint32_t)esp_lba);
    }

    FILE *out = fopen(argv[6], "wb");
    if (!out)
    {
        fprintf(stderr, "mkiso: cannot write %s\n", argv[6]);
        return 1;
    }
    if (fwrite(buf, SEC, (size_t)total, out) != (size_t)total)
    {
        fprintf(stderr, "mkiso: short write\n");
        return 1;
    }
    fclose(out);
    printf("mkiso: %s %ld sectors (iso9660 tree, kernel %ld B, payload %ld B, esp %ld B)\n",
           argv[6], total, lk, lp, le);
    return 0;
}
