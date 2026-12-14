// fatgen - build an 8 MiB FAT16 EFI system partition image from three files.
//   fatgen <out.img> <bootx64.efi> <kernel.bin> <payload.bin>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

#define SEC 512
#define SPC 4
#define RESERVED 1
#define NFATS 2
#define ROOT_ENTRIES 512
#define ROOT_SECTORS (ROOT_ENTRIES * 32 / SEC)
#define TOTAL 32768
#define FATSZ 32
#define NCLU ((TOTAL - (RESERVED + NFATS * FATSZ + ROOT_SECTORS)) / SPC)

static uint8_t img[TOTAL * SEC];
static uint16_t fat[NCLU + 2];

static void fat_entry(uint32_t i, uint16_t v) { fat[i] = v; }

static uint16_t alloc(uint32_t nbytes, uint32_t *start)
{
    uint32_t need = (nbytes + SPC * SEC - 1) / (SPC * SEC);
    static uint32_t next = 2;
    *start = next;
    for (uint32_t i = 0; i < need; i++)
        fat_entry(next + i, (i + 1 < need) ? (uint16_t)(next + i + 1) : 0xFFFF);
    next += need;
    return (uint16_t)need;
}

static uint32_t data_off(uint32_t cluster)
{
    return (RESERVED + NFATS * FATSZ + ROOT_SECTORS + (cluster - 2) * SPC) * SEC;
}

static void write_chain(uint32_t start, const uint8_t *data, uint32_t n)
{
    uint32_t per = SPC * SEC, off = 0;
    uint32_t c = start;
    while (off < n)
    {
        uint32_t chunk = n - off < per ? n - off : per;
        memcpy(img + data_off(c), data + off, chunk);
        off += chunk;
        c = fat[c];
        if (c == 0 || c == 0xFFFF)
            break;
    }
}

static void put_entry(uint8_t *dir, int idx, const char *name, uint8_t attr, uint16_t cluster,
                      uint32_t size)
{
    uint8_t *e = dir + idx * 32;
    char base[9], ext[4];
    memset(base, ' ', 8);
    memset(ext, ' ', 3);
    const char *dot = strchr(name, '.');
    int bl = (int)(dot ? (size_t)(dot - name) : strlen(name));
    if (bl > 8)
        bl = 8;
    for (int i = 0; i < bl; i++)
    {
        char ch = name[i];
        if (ch >= 'a' && ch <= 'z')
            ch = (char)(ch - 32);
        base[i] = ch;
    }
    if (dot)
        for (int i = 0; i < 3 && dot[1 + i]; i++)
        {
            char ch = dot[1 + i];
            if (ch >= 'a' && ch <= 'z')
                ch = (char)(ch - 32);
            ext[i] = ch;
        }
    memcpy(e, base, 8);
    memcpy(e + 8, ext, 3);
    e[11] = attr;
    e[26] = (uint8_t)cluster;
    e[27] = (uint8_t)(cluster >> 8);
    e[28] = (uint8_t)size;
    e[29] = (uint8_t)(size >> 8);
    e[30] = (uint8_t)(size >> 16);
    e[31] = (uint8_t)(size >> 24);
}

static uint8_t *slurp(const char *path, uint32_t *len)
{
    FILE *f = fopen(path, "rb");
    if (!f)
    {
        fprintf(stderr, "fatgen: cannot open %s\n", path);
        exit(1);
    }
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *buf = malloc((size_t)n + 4096);
    if (fread(buf, 1, (size_t)n, f) != (size_t)n)
    {
        fprintf(stderr, "fatgen: short read on %s\n", path);
        exit(1);
    }
    fclose(f);
    *len = (uint32_t)n;
    return buf;
}

int main(int argc, char **argv)
{
    if (argc < 5)
    {
        fprintf(stderr, "usage: fatgen <out.img> <bootx64.efi> <kernel.bin> <payload.bin>\n");
        return 2;
    }

    memset(img, 0, sizeof img);
    memset(fat, 0, sizeof fat);
    fat_entry(0, 0xFFF8);
    fat_entry(1, 0xFFFF);

    uint32_t klen = 0, plen = 0, elen = 0;
    uint8_t *efi = slurp(argv[2], &elen);
    uint8_t *kern = slurp(argv[3], &klen);
    uint8_t *pay = slurp(argv[4], &plen);

    uint32_t cl_efi = 2, cl_boot = 3, cl_efi_file, cl_kern, cl_pay;
    fat_entry(cl_efi, 0xFFFF);
    fat_entry(cl_boot, 0xFFFF);
    fat[0] = 0xFFF8;
    fat[1] = 0xFFFF;
    {
        uint32_t next = 4;
        uint32_t ignore;
        (void)ignore;
        // efi file
        cl_efi_file = next;
        uint32_t need = (elen + SPC * SEC - 1) / (SPC * SEC);
        for (uint32_t i = 0; i < need; i++)
            fat_entry(next + i, (i + 1 < need) ? (uint16_t)(next + i + 1) : 0xFFFF);
        next += need;
        cl_kern = next;
        need = (klen + SPC * SEC - 1) / (SPC * SEC);
        for (uint32_t i = 0; i < need; i++)
            fat_entry(next + i, (i + 1 < need) ? (uint16_t)(next + i + 1) : 0xFFFF);
        next += need;
        cl_pay = next;
        need = (plen + SPC * SEC - 1) / (SPC * SEC);
        for (uint32_t i = 0; i < need; i++)
            fat_entry(next + i, (i + 1 < need) ? (uint16_t)(next + i + 1) : 0xFFFF);
        next += need;
    }

    write_chain(cl_efi_file, efi, elen);
    write_chain(cl_kern, kern, klen);
    write_chain(cl_pay, pay, plen);

    // EFI directory
    uint8_t *efi_dir = img + data_off(cl_efi);
    memset(efi_dir, 0, SPC * SEC);
    memset(efi_dir, ' ', 11);
    efi_dir[0] = '.';
    efi_dir[11] = 0x10;
    efi_dir[26] = (uint8_t)cl_efi;
    memset(efi_dir + 32, ' ', 11);
    efi_dir[32] = '.';
    efi_dir[33] = '.';
    efi_dir[32 + 11] = 0x10;
    put_entry(efi_dir, 2, "BOOT", 0x10, (uint16_t)cl_boot, 0);

    // EFI/BOOT directory
    uint8_t *boot_dir = img + data_off(cl_boot);
    memset(boot_dir, 0, SPC * SEC);
    memset(boot_dir, ' ', 11);
    boot_dir[0] = '.';
    boot_dir[11] = 0x10;
    boot_dir[26] = (uint8_t)cl_boot;
    memset(boot_dir + 32, ' ', 11);
    boot_dir[32] = '.';
    boot_dir[33] = '.';
    boot_dir[32 + 11] = 0x10;
    boot_dir[32 + 26] = (uint8_t)cl_efi;
    put_entry(boot_dir, 2, "BOOTX64.EFI", 0x20, (uint16_t)cl_efi_file, elen);

    // root directory
    uint32_t root_off = (RESERVED + NFATS * FATSZ) * SEC;
    put_entry(img + root_off, 0, "EFI", 0x10, (uint16_t)cl_efi, 0);
    put_entry(img + root_off, 1, "KERNEL.BIN", 0x20, (uint16_t)cl_kern, klen);
    put_entry(img + root_off, 2, "PAYLOAD.BIN", 0x20, (uint16_t)cl_pay, plen);

    // FAT tables
    for (int k = 0; k < NFATS; k++)
    {
        uint8_t *dst = img + (RESERVED + k * FATSZ) * SEC;
        for (int i = 0; i < NCLU + 2; i++)
        {
            dst[i * 2] = (uint8_t)fat[i];
            dst[i * 2 + 1] = (uint8_t)(fat[i] >> 8);
        }
    }

    // boot sector
    uint8_t *bs = img;
    bs[0] = 0xEB;
    bs[1] = 0x3C;
    bs[2] = 0x90;
    memcpy(bs + 3, "INFINITY", 8);
    bs[11] = SEC & 0xFF;
    bs[12] = SEC >> 8;
    bs[13] = SPC;
    bs[14] = RESERVED;
    bs[16] = NFATS;
    bs[17] = ROOT_ENTRIES & 0xFF;
    bs[18] = ROOT_ENTRIES >> 8;
    bs[19] = 0;
    bs[20] = 0;
    bs[21] = 0xF8;
    bs[22] = FATSZ;
    bs[23] = 0;
    bs[24] = 32;
    bs[26] = 64;
    bs[32] = TOTAL & 0xFF;
    bs[33] = (TOTAL >> 8) & 0xFF;
    bs[36] = 0x80;
    bs[38] = 0x29;
    bs[39] = 0x78;
    bs[40] = 0x56;
    bs[41] = 0x34;
    bs[42] = 0x12;
    memcpy(bs + 43, "INFINITYOS ", 11);
    memcpy(bs + 54, "FAT16   ", 8);
    bs[510] = 0x55;
    bs[511] = 0xAA;

    FILE *out = fopen(argv[1], "wb");
    if (!out)
    {
        fprintf(stderr, "fatgen: cannot write %s\n", argv[1]);
        return 1;
    }
    fwrite(img, 1, sizeof img, out);
    fclose(out);
    printf("fatgen: %s 16 MiB ESP (efi %u bytes, kernel %u bytes, payload %u bytes)\n", argv[1],
           elen, klen, plen);
    return 0;
}
