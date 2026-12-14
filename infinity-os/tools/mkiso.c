/* mkiso - Infinity OS bootable ISO builder (ISO9660 + El Torito, BIOS + UEFI).
 * usage: mkiso <stage1> <stage2> <kernel> <payload> <esp.img|-> <out.iso>
 * The UEFI path uses the ESP FAT volume verbatim as the El Torito EFI image, so
 * firmware only needs its FAT driver (no ISO9660 driver required). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

#define SEC 2048
#define LBA_PVD 16
#define LBA_BOOTREC 17
#define LBA_TERM 18
#define LBA_CATALOG 19
#define LBA_ROOTDIR 20
#define LBA_PATH 21
#define LBA_BOOTIMG 32
#define LBA_PAYLOAD 64
#define LBA_ESP 512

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
    uint8_t *b = malloc(n ? n : 1);
    if (n && fread(b, 1, n, f) != (size_t)n)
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
    p[0] = v & 0xff;
    p[1] = v >> 8;
}
static void be16(uint8_t *p, uint16_t v)
{
    p[0] = v >> 8;
    p[1] = v & 0xff;
}
static void le32(uint8_t *p, uint32_t v)
{
    p[0] = v & 0xff;
    p[1] = (v >> 8) & 0xff;
    p[2] = (v >> 16) & 0xff;
    p[3] = v >> 24;
}
static void be32(uint8_t *p, uint32_t v)
{
    p[0] = v >> 24;
    p[1] = (v >> 16) & 0xff;
    p[2] = (v >> 8) & 0xff;
    p[3] = v & 0xff;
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

static int dir_record(uint8_t *rec, const char *name, uint32_t lba, uint32_t size, uint8_t flags)
{
    int nl = (int)strlen(name);
    memset(rec, 0, 33 + nl);
    rec[0] = (uint8_t)(33 + nl);
    both32(rec + 2, lba);
    both32(rec + 10, size);
    rec[18] = 126;
    rec[19] = 1;
    rec[20] = 1;
    rec[25] = flags;
    both16(rec + 28, 1);
    rec[32] = (uint8_t)nl;
    memcpy(rec + 33, name, nl);
    int len = 33 + nl;
    if (len & 1)
        len++;
    return len;
}

static void checksum_entry(uint8_t *val, uint8_t platform, const char *id)
{
    memset(val, 0, 32);
    val[0] = 1;
    val[1] = platform;
    strncpy((char *)val + 4, id, 24);
    uint16_t sum = 0;
    for (int i = 0; i < 32; i += 2)
        sum += (uint16_t)(val[i] | (val[i + 1] << 8));
    sum = (uint16_t)(-(int)sum);
    le16(val + 28, sum);
    val[30] = 0x55;
    val[31] = 0xAA;
}

int main(int argc, char **argv)
{
    if (argc < 7)
    {
        fprintf(stderr, "usage: mkiso <stage1> <stage2> <kernel> <payload> <esp|-> <out>\n");
        return 1;
    }
    long l1, l2, lk, lp, le = 0;
    uint8_t *s1 = slurp(argv[1], &l1);
    uint8_t *s2 = slurp(argv[2], &l2);
    uint8_t *kern = slurp(argv[3], &lk);
    uint8_t *pay = slurp(argv[4], &lp);
    uint8_t *esp = strcmp(argv[5], "-") ? slurp(argv[5], &le) : NULL;

    if (l1 > 512)
    {
        fprintf(stderr, "mkiso: stage1 over 512 bytes\n");
        return 1;
    }
    long boot_len = 512 + 2048 + lk;
    long boot_secs = (boot_len + 511) / 512;
    long img_secs = (boot_len + SEC - 1) / SEC;
    if (boot_len > 65024)
    {
        fprintf(stderr, "mkiso: BIOS boot image %ld over the 65024 window\n", boot_len);
        return 1;
    }

    long esp_secs = esp ? (le + 511) / 512 : 0;
    if (esp_secs > 65535)
    {
        fprintf(stderr, "mkiso: ESP %ld sectors over the El Torito limit\n", esp_secs);
        return 1;
    }

    long total = LBA_PAYLOAD + (lp + SEC - 1) / SEC + 8;
    if (esp && LBA_ESP + (le + SEC - 1) / SEC + 8 > total)
        total = LBA_ESP + (le + SEC - 1) / SEC + 8;

    uint8_t *buf = calloc((size_t)total, SEC);
    if (!buf)
        return 1;

#define PUT(lba, data, n) memcpy(buf + (size_t)(lba) * SEC, (data), (size_t)(n))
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
    PUT(LBA_PAYLOAD, pay, lp);
    if (esp)
        PUT(LBA_ESP, esp, le);

    /* primary volume descriptor */
    uint8_t *pvd = buf + (size_t)LBA_PVD * SEC;
    pvd[0] = 1;
    memcpy(pvd + 1, "CD001", 5);
    pvd[6] = 1;
    strncpy((char *)pvd + 8, "INFINITY", 32);
    strncpy((char *)pvd + 40, "INFINITY_26P1", 32);
    both32(pvd + 80, (uint32_t)total);
    both16(pvd + 120, 1);
    both16(pvd + 124, 1);
    both16(pvd + 128, SEC);
    both32(pvd + 132, 10);
    le32(pvd + 140, LBA_PATH);
    be32(pvd + 148, LBA_PATH);
    dir_record(pvd + 156, "", LBA_ROOTDIR, SEC, 2);
    memset(pvd + 881, '0', 16);
    memset(pvd + 813, '0', 16);
    memset(pvd + 830, '0', 16);
    pvd[881 + 16] = 0;
    pvd[813 + 12] = 0;
    pvd[830 + 14] = 0;
    pvd[882] = 0;

    /* boot record + terminator */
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

    /* path table: one root record */
    uint8_t *pt = buf + (size_t)LBA_PATH * SEC;
    pt[0] = 1;
    le32(pt + 2, LBA_ROOTDIR);
    le16(pt + 6, 1);

    /* root directory */
    uint8_t *root = buf + (size_t)LBA_ROOTDIR * SEC;
    int off = dir_record(root, "", LBA_ROOTDIR, SEC, 2);
    off += dir_record(root + off, "\001", LBA_ROOTDIR, SEC, 2);
    (void)off;

    /* El Torito catalog: BIOS entry, then UEFI entry */
    uint8_t *cat = buf + (size_t)LBA_CATALOG * SEC;
    checksum_entry(cat, 0x00, "Infinity OS");
    uint8_t *e1 = cat + 32;
    e1[0] = 0x88;
    e1[1] = 0x00;
    le16(e1 + 2, 0);
    le16(e1 + 6, (uint16_t)boot_secs);
    le32(e1 + 8, LBA_BOOTIMG);
    if (esp)
    {
        uint8_t *e2 = cat + 64;
        e2[0] = 0x88;
        e2[1] = 0xEF;
        le16(e2 + 2, 0);
        le16(e2 + 6, (uint16_t)esp_secs);
        le32(e2 + 8, LBA_ESP);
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
    printf("mkiso: %s %ld sectors (boot img %ld B, kernel %ld B, payload %ld B, esp %ld B)\n",
           argv[6], total, boot_len, lk, lp, le);
    return 0;
}
