#include "kernel.h"
#include "ata.h"
#include "nvme.h"

int ahci_init(void);
bool ahci_present(void);
u32 ahci_capacity(void);
int ahci_read(u32 lba, u32 count, void *buf);
int ahci_write(u32 lba, u32 count, const void *buf);
void ahci_flush(void);

static bool g_use_ahci;
static bool g_use_nvme;

static u16 g_base, g_ctrl;      // device currently selected
static u8 g_dev;
static u16 g_ata_base = 0x1F0, g_atapi_base = 0x170;
static u8 g_ata_dev, g_atapi_dev;
static bool g_atapi_ok, g_ata_ok;
static u32 g_ata_sectors;

static void delay400(void)
{
    for (int i = 0; i < 4; i++)
        inb(g_ctrl);
}

static int wait_not_busy(void)
{
    for (int i = 0; i < 1000000; i++)
    {
        u8 s = inb(g_base + 7);
        if (!(s & 0x80))
            return 0;
    }
    return -1;
}

static int wait_drq(void)
{
    for (int i = 0; i < 2000000; i++)
    {
        u8 s = inb(g_base + 7);
        if (s & 0x01)
            return -1; // error
        if (!(s & 0x80) && (s & 0x08))
            return 0; // ready to transfer
    }
    return -2;
}

static void select_dev(void)
{
    outb(g_base + 6, (u8)(0xA0 | (g_dev << 4)));
    delay400();
}

static int probe(u16 base, u16 ctrl, u8 dev)
{
    g_base = base;
    g_ctrl = ctrl;
    g_dev = dev;

    outb(ctrl, 0x02); // nIEN
    select_dev();
    outb(base + 2, 0);
    outb(base + 3, 0);
    outb(base + 4, 0);
    outb(base + 5, 0);
    outb(base + 7, 0xA1); // IDENTIFY PACKET DEVICE

    delay400();
    u8 st = inb(base + 7);
    klog("[ata] probe %x:%d st=%x\n", base, dev, st);
    if (st == 0)
        return 0;

    if (wait_not_busy() < 0)
        return 0;

    u8 mid = inb(base + 4), hi = inb(base + 5);
    u8 st2 = inb(base + 7);
    klog("[ata]   sig %x %x st %x\n", mid, hi, st2);
    if ((st2 & 0x08) && !(st2 & 0x01))
    {
        // packet device with data ready: drain the identify block
        for (int i = 0; i < 256; i++)
            inw(base + 0);
        g_atapi_ok = true;
        return 1;
    }
    if (mid == 0x14 && hi == 0xEB)
    {
        g_atapi_ok = true;
        return 1;
    }

    // not ATAPI: try plain ATA IDENTIFY
    select_dev();
    outb(base + 2, 0);
    outb(base + 3, 0);
    outb(base + 4, 0);
    outb(base + 5, 0);
    outb(base + 7, 0xEC);
    delay400();
    if (inb(base + 7) == 0)
        return 0;
    if (wait_not_busy() < 0)
        return 0;
    if (inb(base + 4) != 0 || inb(base + 5) != 0)
        return 0;

    u16 id[256];
    if (wait_drq() < 0)
        return 0;
    for (int i = 0; i < 256; i++)
        id[i] = inw(base + 0);
    g_ata_ok = true;
    g_ata_sectors = (u32)id[60] | ((u32)id[61] << 16);
    return 2;
}

int ata_init(void)
{
    if (nvme_init() == 0)
    {
        g_use_nvme = true;
        g_ata_ok = true;
        g_ata_sectors = nvme_capacity();
        klog("[ata] nvme %u sectors\n", g_ata_sectors);
        return 2;
    }
    if (ahci_init() == 0)
    {
        g_use_ahci = true;
        g_ata_ok = true;
        g_ata_sectors = ahci_capacity();
        return 1;
    }
    g_atapi_ok = g_ata_ok = false;
    g_ata_sectors = 0;
    for (int ch = 0; ch < 2; ch++)
    {
        u16 base = ch == 0 ? 0x1F0 : 0x170;
        u16 ctrl = ch == 0 ? 0x3F6 : 0x376;
        for (u8 dev = 0; dev < 2; dev++)
        {
            int kind = probe(base, ctrl, dev);
            if (kind == 1 && !g_atapi_ok)
            {
                g_atapi_ok = true;
                g_atapi_base = base;
                g_atapi_dev = dev;
            }
            else if (kind == 2 && !g_ata_ok)
            {
                g_ata_ok = true;
                g_ata_base = base;
                g_ata_dev = dev;
            }
        }
    }
    klog("[ata] atapi=%d ata=%d sectors=%lu base=%x\n", g_atapi_ok, g_ata_ok, g_ata_sectors, g_base);
    return g_atapi_ok || g_ata_ok;
}

bool ata_present(void) { return g_ata_ok; }
bool atapi_present(void) { return g_atapi_ok; }
u32 ata_capacity(void) { return g_ata_sectors; }

static int atapi_packet(const u8 *cdb, void *buf, u32 bytes)
{
    g_base = g_atapi_base;
    g_dev = g_atapi_dev;
    g_ctrl = g_base == 0x1F0 ? 0x3F6 : 0x376;
    outb(g_ctrl, 0x02);
    select_dev();
    outb(g_base + 2, 0);
    outb(g_base + 3, 0);
    outb(g_base + 4, 0xFF);
    outb(g_base + 5, 0xFF);
    outb(g_base + 7, 0xA0);
    if (wait_drq() < 0)
    {
        klog("[atapi] no drq before cdb st=%x\n", inb(g_base + 7));
        return -1;
    }
    for (int i = 0; i < 6; i++)
        outw(g_base + 0, (u16)cdb[i * 2] | ((u16)cdb[i * 2 + 1] << 8));

    if (wait_drq() < 0)
    {
        klog("[atapi] no drq after cdb st=%x\n", inb(g_base + 7));
        return -2;
    }
    u16 *p = buf;
    for (u32 i = 0; i < bytes / 2; i++)
        p[i] = inw(g_base + 0);
    wait_not_busy();
    return 0;
}

int atapi_read(u32 lba, u32 count, void *buf)
{
    if (!g_atapi_ok)
        return -1;
    u8 *p = buf;
    for (u32 i = 0; i < count; i++)
    {
        u8 cdb[12] = {0xA8, 0, (u8)(lba >> 24), (u8)(lba >> 16), (u8)(lba >> 8), (u8)lba,
                      0, 0, 0, 1, 0, 0};
        if (atapi_packet(cdb, p + (usize)i * 2048, 2048) < 0)
            return -1;
        lba++;
    }
    return 0;
}

static int ata_io(bool write, u32 lba, u32 count, void *buf)
{
    if (!g_ata_ok)
        return -1;
    g_base = g_ata_base;
    g_dev = g_ata_dev;
    g_ctrl = g_base == 0x1F0 ? 0x3F6 : 0x376;
    outb(g_ctrl, 0x02);
    u16 *p = buf;
    for (u32 i = 0; i < count; i++)
    {
        select_dev();
        outb(g_base + 2, 1);
        outb(g_base + 3, (u8)(lba & 0xFF));
        outb(g_base + 4, (u8)((lba >> 8) & 0xFF));
        outb(g_base + 5, (u8)((lba >> 16) & 0xFF));
        outb(g_base + 6, (u8)(0xE0 | (g_dev << 4) | ((lba >> 24) & 0x0F)));
        outb(g_base + 7, write ? 0x30 : 0x20);

        delay400();
        if (wait_not_busy() < 0)
        {
            klog("ata: busy timeout");
            return -1;
        }
        u8 st = inb(g_base + 7);
        if (st & 0x01)
        {
            klog("ata: dev error");
            return -1;
        }
        if (write)
        {
            if (wait_drq() < 0)
            {
                klog("ata: no drq on write");
                return -1;
            }
            for (int w = 0; w < 256; w++)
                outw(g_base + 0, p[w]);
        }
        else
        {
            if (wait_drq() < 0)
                return -1;
            for (int w = 0; w < 256; w++)
                p[w] = inw(g_base + 0);
        }
        p += 256;
        wait_not_busy();
        lba++;
    }
    return 0;
}

const char *ata_kind(void)
{
    if (g_use_nvme)
        return "NVMe";
    if (g_use_ahci)
        return "AHCI";
    return "ATA";
}

int ata_read(u32 lba, u32 count, void *buf)
{
    if (g_use_nvme)
        return nvme_read(lba, count, buf);
    if (g_use_ahci)
        return ahci_read(lba, count, buf);
    return ata_io(false, lba, count, buf);
}
int ata_write(u32 lba, u32 count, const void *buf)
{
    if (g_use_nvme)
        return nvme_write(lba, count, buf);
    if (g_use_ahci)
        return ahci_write(lba, count, buf);
    return ata_io(true, lba, count, (void *)buf);
}

void ata_flush(void)
{
    if (g_use_nvme)
    {
        nvme_flush();
        return;
    }
    if (g_use_ahci)
    {
        ahci_flush();
        return;
    }
    if (!g_ata_ok)
        return;
    g_base = g_ata_base;
    g_dev = g_ata_dev;
    g_ctrl = g_base == 0x1F0 ? 0x3F6 : 0x376;
    select_dev();
    outb(g_base + 7, 0xE7);
    wait_not_busy();
}
