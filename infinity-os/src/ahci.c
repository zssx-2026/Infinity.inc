#include "kernel.h"

// AHCI (SATA) host bus adapter driver. UEFI machines expose their disks through
// AHCI only, so the installer needs this to see and format a target disk.

#define HBA_CAP 0x00
#define HBA_GHC 0x04
#define HBA_IS 0x08
#define HBA_PI 0x0C
#define HBA_VS 0x10
#define PORT_BASE 0x100
#define PORT_STRIDE 0x80

#define P_CLB 0x00
#define P_CLBU 0x04
#define P_FB 0x08
#define P_FBU 0x0C
#define P_IS 0x10
#define P_IE 0x14
#define P_CMD 0x18
#define P_TFD 0x20
#define P_SIG 0x24
#define P_SSTS 0x28
#define P_CI 0x38
#define P_CMD_ST 0x0001
#define P_CMD_FRE 0x0010
#define P_CMD_FR 0x4000
#define P_CMD_CR 0x8000

#define FIS_H2D 0x27
#define ATA_IDENTIFY 0xEC
#define ATA_READ_DMA_EXT 0x25
#define ATA_WRITE_DMA_EXT 0x35
#define ATA_FLUSH 0xEA

#define CHUNK_SECTORS 32

static volatile u32 *g_abar;
static u32 g_port;
static u32 g_sectors;
static bool g_ok;

static u8 g_cmdlist[1024] __attribute__((aligned(4096)));
static u8 g_rxfis[256] __attribute__((aligned(4096)));
static u8 g_cmdtbl[256] __attribute__((aligned(4096)));
static u8 g_buf[CHUNK_SECTORS * 512] __attribute__((aligned(4096)));

static u32 rd32(u32 off) { return *(volatile u32 *)((u8 *)g_abar + off); }
static void wr32(u32 off, u32 v) { *(volatile u32 *)((u8 *)g_abar + off) = v; }
static u32 prd(u32 reg) { return rd32(PORT_BASE + g_port * PORT_STRIDE + reg); }
static void prw(u32 reg, u32 v) { wr32(PORT_BASE + g_port * PORT_STRIDE + reg, v); }

static u32 pci_cfg(u8 bus, u8 dev, u8 fn, u8 off)
{
    outl(0xCF8, 0x80000000u | ((u32)bus << 16) | ((u32)dev << 11) | ((u32)fn << 8) | (off & 0xFC));
    return inl(0xCFC);
}

static bool port_idle(void)
{
    for (int i = 0; i < 200000; i++)
        if (!(prd(P_CMD) & (P_CMD_CR | P_CMD_FR)))
            return true;
    return false;
}

static int port_start(void)
{
    u32 cmd = prd(P_CMD);
    cmd &= ~P_CMD_ST;
    prw(P_CMD, cmd);
    if (!port_idle())
        return -1;
    cmd = prd(P_CMD) | P_CMD_FRE;
    prw(P_CMD, cmd);
    for (int i = 0; i < 200000; i++)
        if (prd(P_CMD) & P_CMD_FRE)
            break;
    cmd = prd(P_CMD) | P_CMD_ST;
    prw(P_CMD, cmd);
    return 0;
}

static int port_stop(void)
{
    u32 cmd = prd(P_CMD);
    cmd &= ~(P_CMD_ST | P_CMD_FRE);
    prw(P_CMD, cmd);
    return port_idle() ? 0 : -1;
}

// one ATA command through the port; buf may be NULL for IDENTIFY-less commands
static int ahci_exec(u8 command, u64 lba, u32 sectors, void *buf, u32 bytes, bool write)
{
    if (port_stop() != 0)
        return -1;
    for (u32 i = 0; i < 1024; i++)
        g_cmdlist[i] = 0;
    for (u32 i = 0; i < 256; i++)
        g_rxfis[i] = 0;
    for (u32 i = 0; i < 256; i++)
        g_cmdtbl[i] = 0;

    prw(P_CLB, (u32)(u64)g_cmdlist);
    prw(P_CLBU, (u32)((u64)g_cmdlist >> 32));
    prw(P_FB, (u32)(u64)g_rxfis);
    prw(P_FBU, (u32)((u64)g_rxfis >> 32));
    prw(P_IS, 0xFFFFFFFFu);

    u8 *cfis = g_cmdtbl;
    cfis[0] = FIS_H2D;
    cfis[1] = 0x80;
    cfis[2] = command;
    cfis[4] = (u8)(lba);
    cfis[5] = (u8)(lba >> 8);
    cfis[6] = (u8)(lba >> 16);
    cfis[7] = 0x40;
    cfis[8] = (u8)(lba >> 24);
    cfis[9] = (u8)(lba >> 32);
    cfis[10] = (u8)(lba >> 40);
    cfis[12] = (u8)(sectors);
    cfis[13] = (u8)(sectors >> 8);
    cfis[15] = 0;

    u32 *hdr = (u32 *)g_cmdlist;
    u32 prdtl = bytes ? 1u : 0u;
    hdr[0] = (prdtl << 16) | 5u | (write ? (1u << 6) : 0u) | (1u << 7);
    hdr[1] = 0; // PRDBC, filled in by the HBA
    hdr[2] = (u32)(u64)g_cmdtbl;
    hdr[3] = (u32)((u64)g_cmdtbl >> 32);

    if (bytes)
    {
        u32 *prdt = (u32 *)(g_cmdtbl + 0x80);
        prdt[0] = (u32)(u64)buf;
        prdt[1] = (u32)((u64)buf >> 32);
        prdt[2] = 0;
        prdt[3] = bytes - 1;
    }

    if (port_start() != 0)
        return -1;
    prw(P_CI, 1);
    for (u32 i = 0; i < 2000000u; i++)
    {
        if (!(prd(P_CI) & 1))
        {
            u32 isr = prd(P_IS);
            prw(P_IS, isr);
            if (isr & 0x40000000u)
                return -1;
            return 0;
        }
    }
    return -1;
}

int ahci_init(void)
{
    u8 bus = 0, dev = 0, fn = 0;
    bool found = false;
    for (int b = 0; b < 8 && !found; b++)
        for (int d = 0; d < 32 && !found; d++)
            for (int f = 0; f < 8 && !found; f++)
            {
                u32 id = pci_cfg((u8)b, (u8)d, (u8)f, 0);
                if ((id & 0xFFFF) == 0xFFFF)
                    continue;
                u32 cls = pci_cfg((u8)b, (u8)d, (u8)f, 8);
                klog("[pci] %x:%x.%x id=%x cls=%x", (unsigned)b, (unsigned)d, (unsigned)f, id, cls >> 8);
                if ((cls >> 24) != 1 || ((cls >> 16) & 0xFF) != 6 || ((cls >> 8) & 0xFF) != 1)
                    continue;
                bus = (u8)b;
                dev = (u8)d;
                fn = (u8)f;
                found = true;
            }
    if (!found)
        return -1;

    u32 cmd = pci_cfg(bus, dev, fn, 4);
    outl(0xCF8, 0x80000000u | ((u32)bus << 16) | ((u32)dev << 11) | ((u32)fn << 8) | 0x04);
    outl(0xCFC, cmd | 0x6);

    u32 abar = pci_cfg(bus, dev, fn, 0x24) & 0xFFFFF800u;
    klog("[ahci] %x:%x.%x abar=%x\n", (unsigned)bus, (unsigned)dev, (unsigned)fn, abar);
    if (!abar)
        return -1;
    g_abar = (volatile u32 *)(u64)abar;

    wr32(HBA_GHC, rd32(HBA_GHC) | 0x80000000u); // AHCI enable
    u32 pi = rd32(HBA_PI);
    g_sectors = 0;
    g_ok = false;
    for (u32 p = 0; p < 32; p++)
    {
        if (!(pi & (1u << p)))
            continue;
        g_port = p;
        u32 ssts = prd(P_SSTS);
        klog("[ahci] port %u ssts=%x sig=%x\n", p, ssts, prd(P_SIG));
        if ((ssts & 0xF) != 3)
            continue;
        u32 sig = prd(P_SIG);
        if (sig != 0x101 && sig != 0)
            continue; // only plain ATA disks matter here
        int ir = ahci_exec(ATA_IDENTIFY, 0, 1, g_buf, 512, false);
    {
        u32 *h = (u32 *)g_cmdlist;
        u32 *pd = (u32 *)(g_cmdtbl + 0x80);
        klog("[ahci] hdr %x %x ct=%x buf=%x p0=%x p3=%x\n", h[0], h[1],
             (u32)(u64)g_cmdtbl, (u32)(u64)g_buf, pd[0], pd[3]);
    }
        klog("[ahci] tfd=%x isr=%x b0=%x b1=%x\n",  prd(P_TFD), prd(P_IS), g_buf[0], g_buf[1]);
        klog("[ahci] identify=%d\n", ir);
        if (ir != 0)
            continue;
        u16 *id = (u16 *)g_buf;
        klog("[ahci] id49=%x id83=%x lba28=%x:%x lba48=%x:%x:%x:%x", id[49], id[83], id[60],
             id[61], id[100], id[101], id[102], id[103]);
        if (!(id[49] & 0x0200))
            continue; // no LBA support
        u64 lba48 = 0;
        if (id[83] & 0x0400)
            lba48 = ((u64)id[100] | ((u64)id[101] << 16) | ((u64)id[102] << 32) |
                     ((u64)id[103] << 48));
        u32 lba28 = ((u32)id[60] | ((u32)id[61] << 16));
        u64 total = lba48 ? lba48 : lba28;
        if (!total)
            continue;
        g_sectors = total > 0xFFFFFFFFull ? 0xFFFFFFFFull : (u32)total;
        g_ok = true;
        klog("[ahci] port %u: %lu sectors\n", p, (unsigned long)g_sectors);
        break;
    }
    return g_ok ? 0 : -1;
}

bool ahci_present(void) { return g_ok; }
u32 ahci_capacity(void) { return g_sectors; }

int ahci_read(u32 lba, u32 count, void *buf)
{
    u8 *out = (u8 *)buf;
    while (count)
    {
        u32 n = count > CHUNK_SECTORS ? CHUNK_SECTORS : count;
        if (ahci_exec(ATA_READ_DMA_EXT, lba, n, g_buf, n * 512, false) != 0)
            return -1;
        memcpy(out, g_buf, n * 512);
        out += n * 512;
        lba += n;
        count -= n;
    }
    return 0;
}

int ahci_write(u32 lba, u32 count, const void *buf)
{
    const u8 *in = (const u8 *)buf;
    while (count)
    {
        u32 n = count > CHUNK_SECTORS ? CHUNK_SECTORS : count;
        memcpy(g_buf, in, n * 512);
        if (ahci_exec(ATA_WRITE_DMA_EXT, lba, n, g_buf, n * 512, true) != 0)
            return -1;
        in += n * 512;
        lba += n;
        count -= n;
    }
    return 0;
}

void ahci_flush(void) { ahci_exec(ATA_FLUSH, 0, 0, NULL, 0, false); }
