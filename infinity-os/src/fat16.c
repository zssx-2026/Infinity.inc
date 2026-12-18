#include "kernel.h"
#include "ata.h"

// FAT16 writer for the UEFI system partition. The installer lays down the boot
// files there so firmware can load \EFI\BOOT\BOOTX64.EFI from the disk.

#define SPCSEC 4            // 2 KiB clusters
#define RSVD 1
#define NFATS 2
#define ROOTENTS 512

static u32 g_lba;  // partition start (512-byte sectors)
static u32 g_secs; // partition size in sectors
static u32 g_spc = SPCSEC;
static u32 g_fatsz;
static u32 g_clusters;
static u8 sec[512] __attribute__((aligned(16)));

static void wr(u32 lba, const void *data, u32 n)
{
    ata_write(lba, n, data);
}

static void fat_set(u32 cluster, u16 value)
{
    u32 off = (cluster * 2) / 512;
    u32 sub = (cluster * 2) % 512;
    for (u32 i = 0; i < NFATS; i++)
    {
        u32 base = g_lba + RSVD + i * g_fatsz + off;
        if (ata_read(base, 1, sec) < 0)
            return;
        *(u16 *)(sec + sub) = value;
        ata_write(base, 1, sec);
    }
}

static void dirent(u8 *e, const char *name, u8 attr, u16 cluster, u32 size)
{
    memset(e, 0, 32);
    int i = 0;
    for (; i < 11 && name[i]; i++)
        e[i] = (u8)name[i];
    for (; i < 11; i++)
        e[i] = ' ';
    e[11] = attr;
    *(u16 *)(e + 26) = cluster;
    *(u32 *)(e + 28) = size;
}

// writes data into a cluster chain starting at `first`, returns clusters used
static u32 write_chain(u32 first, const u8 *data, u32 len)
{
    u32 per = g_spc * 512;
    u32 need = (len + per - 1) / per;
    if (!need)
        need = 1;
    for (u32 i = 0; i < need; i++)
    {
        u32 cl = first + i;
        fat_set(cl, (i + 1 < need) ? (u16)(cl + 1) : 0xFFFF);
        u32 off = g_lba + RSVD + NFATS * g_fatsz + (ROOTENTS * 32) / 512 + (cl - 2) * g_spc;
        u32 n = len - i * per;
        if (n > per)
            n = per;
        memset(sec, 0, sizeof sec);
        u32 done = 0;
        while (done < per)
        {
            u32 chunk = per - done > sizeof sec ? sizeof sec : per - done;
            memset(sec, 0, sizeof sec);
            if (done < n)
            {
                u32 copy = n - done > chunk ? chunk : n - done;
                memcpy(sec, data + i * per + done, copy);
            }
            if (ata_write(off + done / 512, 1, sec) < 0)
                return 0;
            done += chunk;
        }
    }
    return need;
}

int fat16_install_uefi(u32 lba, u32 sectors, const void *efi, u32 efi_len, const void *kern,
                       u32 klen, const void *pay, u32 plen)
{
    g_lba = lba;
    g_secs = sectors;
    g_spc = SPCSEC;
    u32 data_secs = sectors - RSVD - (ROOTENTS * 32) / 512;
    // grow the cluster size until the FAT16 cluster count fits
    while ((data_secs / g_spc) > 65000u)
        g_spc *= 2;
    g_clusters = data_secs / g_spc;
    g_fatsz = ((g_clusters + 2) * 2 + 511) / 512;

    // boot sector
    memset(sec, 0, sizeof sec);
    sec[0] = 0xEB;
    sec[1] = 0x3C;
    sec[2] = 0x90;
    memcpy(sec + 3, "INFINITY", 8);
    *(u16 *)(sec + 11) = 512;
    sec[13] = (u8)g_spc;
    *(u16 *)(sec + 14) = RSVD;
    sec[16] = NFATS;
    *(u16 *)(sec + 17) = ROOTENTS;
    if (sectors < 65536)
        *(u16 *)(sec + 19) = (u16)sectors;
    else
        *(u32 *)(sec + 32) = sectors;
    sec[21] = 0xF8;
    *(u16 *)(sec + 22) = (u16)g_fatsz;
    *(u16 *)(sec + 24) = 32;
    *(u16 *)(sec + 26) = 64;
    sec[36] = 0x80;
    sec[38] = 0x29;
    *(u32 *)(sec + 39) = 0x31365049;
    memcpy(sec + 43, "INFINITY OS", 11);
    memcpy(sec + 54, "FAT16   ", 8);
    sec[510] = 0x55;
    sec[511] = 0xAA;
    if (ata_write(lba, 1, sec) < 0)
        return -1;

    // both FATs: media descriptor + EOC for the reserved cluster
    for (u32 f = 0; f < NFATS; f++)
        for (u32 s = 0; s < g_fatsz; s++)
        {
            memset(sec, 0, sizeof sec);
            if (s == 0)
            {
                *(u16 *)(sec + 0) = 0xFFF8;
                *(u16 *)(sec + 2) = 0xFFFF;
            }
            if (ata_write(g_lba + RSVD + f * g_fatsz + s, 1, sec) < 0)
                return -1;
        }

    // clusters: 2 = EFI, 3 = BOOT, then the three files
    u32 cl_efi = 2, cl_boot = 3;
    u32 cl_app = 4;
    u32 app_used = write_chain(cl_app, (const u8 *)efi, efi_len);
    u32 cl_kern = cl_app + app_used;
    u32 kern_used = write_chain(cl_kern, (const u8 *)kern, klen);
    u32 cl_pay = cl_kern + kern_used;
    write_chain(cl_pay, (const u8 *)pay, plen);

    fat_set(cl_efi, 0xFFFF);
    fat_set(cl_boot, 0xFFFF);

    u32 data_off = g_lba + RSVD + NFATS * g_fatsz + (ROOTENTS * 32) / 512;
    u8 cluster_buf[SPCSEC * 512 * 4];

    // EFI directory
    memset(cluster_buf, 0, sizeof cluster_buf);
    dirent(cluster_buf + 0, ".          ", 0x10, (u16)cl_efi, 0);
    dirent(cluster_buf + 32, "..         ", 0x10, 0, 0);
    dirent(cluster_buf + 64, "BOOT       ", 0x10, (u16)cl_boot, 0);
    if (ata_write(data_off + (cl_efi - 2) * g_spc, g_spc, cluster_buf) < 0)
        return -1;

    // BOOT directory
    memset(cluster_buf, 0, sizeof cluster_buf);
    dirent(cluster_buf + 0, ".          ", 0x10, (u16)cl_boot, 0);
    dirent(cluster_buf + 32, "..         ", 0x10, (u16)cl_efi, 0);
    dirent(cluster_buf + 64, "BOOTX64 EFI", 0x20, (u16)cl_app, efi_len);
    if (ata_write(data_off + (cl_boot - 2) * g_spc, g_spc, cluster_buf) < 0)
        return -1;

    // root directory
    memset(cluster_buf, 0, sizeof cluster_buf);
    u8 *root = cluster_buf;
    for (u32 s = 0; s < (ROOTENTS * 32) / 512; s++)
    {
        memset(root, 0, 512);
        if (s == 0)
        {
            dirent(root + 0, "INFINITY 26", 0x08, 0, 0);
            dirent(root + 32, "EFI        ", 0x10, (u16)cl_efi, 0);
            dirent(root + 64, "KERNEL  BIN", 0x20, (u16)cl_kern, klen);
            dirent(root + 96, "PAYLOAD BIN", 0x20, (u16)cl_pay, plen);
        }
        if (ata_write(g_lba + RSVD + NFATS * g_fatsz + s, 1, root) < 0)
            return -1;
    }

    ata_flush();
    klog("[fat] ESP at %u: %u clusters, %u sectors/cluster\n", lba, g_clusters, g_spc);
    return 0;
}
