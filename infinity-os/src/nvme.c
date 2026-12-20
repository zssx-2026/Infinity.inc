// Polled NVMe driver: admin queues, identify, one IO queue pair, PRP-based
// reads and writes. No interrupts, no VMX, no reliance on firmware state.
#include "kernel.h"
#include "bootinfo.h"

#define NVME_REG_CAP 0x00
#define NVME_REG_CC 0x14
#define NVME_REG_CSTS 0x1C
#define NVME_REG_AQA 0x24
#define NVME_REG_ASQ 0x28
#define NVME_REG_ACQ 0x30

#define NVME_CC_EN (1u << 0)
#define NVME_CC_CSS_NVM (0u << 4)
#define NVME_CC_MPS (0u << 7)
#define NVME_CC_AMS (0u << 11)
#define NVME_CC_IOSQES (6u << 16)
#define NVME_CC_IOCQES (4u << 20)
#define NVME_CSTS_RDY (1u << 0)
#define NVME_CSTS_CFS (1u << 1)

#define Q_DEPTH 8
#define NVME_ADMIN_QID 0
#define NVME_IO_QID 1

typedef struct
{
    u32 cdw0;
    u32 nsid;
    u64 rsvd;
    u64 mptr;
    u64 prp1;
    u64 prp2;
    u32 cdw10;
    u32 cdw11;
    u32 cdw12;
    u32 cdw13;
    u32 cdw14;
    u32 cdw15;
} NvmeCmd;

typedef struct
{
    u32 result;
    u32 rsvd;
    u16 sq_head;
    u16 sq_id;
    u16 cid;
    u16 status;
} NvmeCpl;

static volatile u8 *g_regs;
static u32 g_bar_hi;

static u64 g_pdpt_mmio[512] __attribute__((aligned(4096)));
static u64 g_pd_mmio[512] __attribute__((aligned(4096)));

// 64-bit BARs sit far above the identity map the firmware set up, so map the
// 1 GiB window that holds the controller registers ourselves, uncached.
static int mmio_map(u64 phys)
{
    u64 cr3;
    __asm__ volatile("mov %%cr3, %0" : "=r"(cr3));
    u64 *pml4 = (u64 *)(usize)(cr3 & ~0xFFFull);
    u32 i4 = (u32)((phys >> 39) & 0x1FF);
    u32 i3 = (u32)((phys >> 30) & 0x1FF);
    u64 base = phys & ~0x3FFFFFull;
    if ((pml4[i4] & 1) == 0)
    {
        for (int i = 0; i < 512; i++)
            g_pdpt_mmio[i] = 0;
        pml4[i4] = (u64)(usize)g_pdpt_mmio | 3;
    }
    u64 *pdpt = (u64 *)(usize)(pml4[i4] & ~0xFFFull);
    if ((pdpt[i3] & 1) == 0)
    {
        for (int i = 0; i < 512; i++)
            g_pd_mmio[i] = 0;
        pdpt[i3] = (u64)(usize)g_pd_mmio | 3;
    }
    u64 *pd = (u64 *)(usize)(pdpt[i3] & ~0xFFFull);
    for (u32 j = 0; j < 512; j++)
        pd[j] = (base + ((u64)j << 21)) | 0x83 | 0x18;
    __asm__ volatile("mov %0, %%cr3" ::"r"(cr3));
    return 0;
}


static bool g_ok;
static u32 g_sectors;   // 512-byte units, like the ATA path
static u32 g_lba_size = 512;
static u32 g_nsid = 1;

static u8 g_asq[Q_DEPTH * 64] __attribute__((aligned(4096)));
static u8 g_acq[Q_DEPTH * 16] __attribute__((aligned(4096)));
static u8 g_isq[Q_DEPTH * 64] __attribute__((aligned(4096)));
static u8 g_icq[Q_DEPTH * 16] __attribute__((aligned(4096)));
static u8 g_ident[4096] __attribute__((aligned(4096)));
static u8 g_bounce[8192] __attribute__((aligned(4096)));

static u32 g_sq_tail[2], g_cq_head[2];
static u32 g_cq_phase[2];

static inline u32 reg_rd(u32 off) { return *(volatile u32 *)(g_regs + off); }
static inline void reg_wr(u32 off, u32 v) { *(volatile u32 *)(g_regs + off) = v; }
static inline u64 reg_rd64(u32 off) { return *(volatile u64 *)(g_regs + off); }
static inline void reg_wr64(u32 off, u64 v) { *(volatile u64 *)(g_regs + off) = v; }

static u64 g_ecam;

static u32 mcfg_from_rsdp(u64 p_addr)
{
    char *p = (char *)(usize)p_addr;
    if (!p || p[0] != 'R' || p[1] != 'S' || p[2] != 'D' || p[3] != ' ')
        return 0;
    bool xsdt = p[15] >= 2;
    u64 tbl = xsdt ? *(u64 *)(p + 24) : (u64)(*(u32 *)(p + 16));
    if (!tbl)
        return 0;
    u32 len = *(u32 *)(usize)(tbl + 4);
    u32 count = (len - 36) / (xsdt ? 8 : 4);
    for (u32 i = 0; i < count; i++)
    {
        u64 e = xsdt ? *(u64 *)(usize)(tbl + 36 + i * 8)
                     : (u64)(*(u32 *)(usize)(tbl + 36 + i * 4));
        if (!e)
            continue;
        char *t = (char *)(usize)e;
        klog("[nvme] tbl %.4s\n", t);
        if (t[0] == 'M' && t[1] == 'C' && t[2] == 'F' && t[3] == 'G')
        {
            u64 base = *(u64 *)(usize)(e + 44);
            klog("[nvme] mcfg base=%x\n", (u32)base);
            return (u32)base;
        }
    }
    return 0;
}

static u32 acpi_find_mcfg(void)
{
    u64 handed = ((u64)boot_info()->acpi_hi << 32) | boot_info()->acpi_lo;
    if (handed)
    {
        u32 base = mcfg_from_rsdp(handed);
        if (base)
            return base;
    }
    for (u64 addr = 0x80000; addr < 0x1000000; addr += 16)
    {
        char *p = (char *)(usize)addr;
        if (p[0] == 'R' && p[1] == 'S' && p[2] == 'D' && p[3] == ' ' && p[4] == 'P' &&
            p[5] == 'T' && p[6] == 'R' && p[7] == ' ')
        {
            bool xsdt = p[15] >= 2;
            u64 tbl = xsdt ? *(u64 *)(p + 24) : (u64)(*(u32 *)(p + 16));
            if (!tbl)
                continue;
            u32 len = *(u32 *)(usize)(tbl + 4);
            u32 count = (len - 36) / (xsdt ? 8 : 4);
            for (u32 i = 0; i < count; i++)
            {
                u64 e = xsdt ? *(u64 *)(usize)(tbl + 36 + i * 8)
                             : (u64)(*(u32 *)(usize)(tbl + 36 + i * 4));
                if (!e)
                    continue;
                char *t = (char *)(usize)e;
                if (t[0] == 'M' && t[1] == 'C' && t[2] == 'F' && t[3] == 'G')
                    return (u32)(*(u64 *)(usize)(e + 44));
            }
        }
    }
    return 0;
}

static u32 pci_read(u8 bus, u8 dev, u8 fn, u8 off)
{
    if (g_ecam)
        return *(volatile u32 *)(usize)(g_ecam + ((u64)bus << 20) + ((u64)dev << 15) +
                                      ((u64)fn << 12) + (off & 0xFC));
    outl(0xCF8, 0x80000000u | ((u32)bus << 16) | ((u32)dev << 11) | ((u32)fn << 8) | (off & 0xFC));
    return inl(0xCFC);
}

static void pci_write(u8 bus, u8 dev, u8 fn, u8 off, u32 v)
{
    if (g_ecam)
    {
        *(volatile u32 *)(usize)(g_ecam + ((u64)bus << 20) + ((u64)dev << 15) +
                                ((u64)fn << 12) + (off & 0xFC)) = v;
        return;
    }
    outl(0xCF8, 0x80000000u | ((u32)bus << 16) | ((u32)dev << 11) | ((u32)fn << 8) | (off & 0xFC));
    outl(0xCFC, v);
}

static int nvme_wait_ready(bool want)
{
    for (u32 spin = 0; spin < 2000000; spin++)
    {
        u32 csts = reg_rd(NVME_REG_CSTS);
        if (((csts & NVME_CSTS_RDY) != 0) == want)
            return 0;
        if (csts & NVME_CSTS_CFS)
            return -1;
    }
    return -1;
}

static void nvme_submit(u16 qid, NvmeCmd *cmd, u32 cid);

static int nvme_poll(u16 qid, u32 *result)
{
    for (u32 spin = 0; spin < 5000000; spin++)
    {
        volatile NvmeCpl *c = (volatile NvmeCpl *)(g_acq + 0);
        if (qid == NVME_IO_QID)
            c = (volatile NvmeCpl *)(g_icq + 0);
        u32 idx = g_cq_head[qid] % Q_DEPTH;
        volatile NvmeCpl *slot = (volatile NvmeCpl *)((qid == NVME_IO_QID ? g_icq : g_acq) + idx * 16);
        __asm__ volatile("mfence" ::: "memory");
        u16 status = slot->status;
        if ((status & 1) == (u16)g_cq_phase[qid])
        {
            if (result)
                *result = slot->result;
            u16 code = (u16)(status >> 1);
            if (code)
                klog("[nvme] cq status=%x qid=%u ", code, qid);
            g_cq_head[qid]++;
            if (g_cq_head[qid] % Q_DEPTH == 0)
                g_cq_phase[qid] ^= 1;
            *(volatile u32 *)(g_regs + 0x1000 + (2 * qid + 1) * 4) = g_cq_head[qid];
            return code ? -1 : 0;
        }
    }
    klog("[nvme] cq timeout qid=%u head=%u phase=%u ", qid, g_cq_head[qid], g_cq_phase[qid]);
    return -2;
}

static int nvme_cmd(u16 qid, NvmeCmd *c, u32 *result)
{
    u8 *sq = (qid == NVME_IO_QID) ? g_isq : g_asq;
    u32 idx = g_sq_tail[qid] % Q_DEPTH;
    NvmeCmd *slot = (NvmeCmd *)(sq + idx * 64);
    *slot = *c;
    g_sq_tail[qid]++;
    *(volatile u32 *)(g_regs + 0x1000 + (2 * qid) * 4) = g_sq_tail[qid];
    return nvme_poll(qid, result);
}

int nvme_init(void)
{
    g_ecam = acpi_find_mcfg();
    klog("[nvme] ecam=%x r0=%x ", (u32)g_ecam, g_ecam ? *(volatile u32 *)(usize)g_ecam : 0);
    if (!g_ecam)
    {
        klog("[nvme] no PCIe config window\n");
        return -1;
    }
    u8 bus = 0, dev = 0, fn = 0;
    u32 bar0 = 0, bar1 = 0;
    bool found = false;
    for (u32 b = 0; b < 8 && !found; b++)
        for (u32 d = 0; d < 32 && !found; d++)
            for (u32 f = 0; f < 8; f++)
            {
                u32 id = pci_read((u8)b, (u8)d, (u8)f, 0);
                if ((id & 0xFFFF) == 0xFFFF)
                    continue;
                u32 cls = pci_read((u8)b, (u8)d, (u8)f, 8);
                if (b > 0)
                    klog("[nvme] dev %x:%x.%x id=%x cls=%x\n", (u32)b, (u32)d, (u32)f, id,
                         cls >> 16);
                if ((cls >> 24) != 0x01 || ((cls >> 16) & 0xFF) != 0x08)
                    continue;
                u32 cmd = pci_read((u8)b, (u8)d, (u8)f, 4);
                pci_write((u8)b, (u8)d, (u8)f, 4, cmd | 0x6);
                {
                    u32 raw0 = pci_read((u8)b, (u8)d, (u8)f, 0x10);
                    u32 raw1 = pci_read((u8)b, (u8)d, (u8)f, 0x14);
                    if (((raw0 >> 1) & 3) == 2)
                    {
                        bar1 = raw1;
                        g_bar_hi = raw1;
                        bar0 = raw0 & 0xFFFFFFF0u;
                    }
                    else
                    {
                        bar0 = raw0 & 0xFFFFFFF0u;
                        bar1 = 0;
                        g_bar_hi = 0;
                    }
                    klog("[nvme] bar=%x hi=%x ", bar0, g_bar_hi);
                }
                bus = (u8)b;
                dev = (u8)d;
                fn = (u8)f;
                found = true;
                break;
            }
    for (u32 bb = 0; bb < 2; bb++)
        for (u32 dd = 0; dd < 32; dd++)
        {
            u32 id = pci_read((u8)bb, (u8)dd, 0, 0);
            u32 cl = pci_read((u8)bb, (u8)dd, 0, 8);
            if ((id & 0xFFFF) != 0xFFFF && (id & 0xFFFF) != 0 && (cl >> 16) == 0x0108)
                klog("[nvme] HIT b%d d%d id=%x cl=%x ", bb, dd, id, cl >> 16);
        }

    if (!found || (!bar0 && !g_bar_hi))
    {
        klog("[nvme] no controller\n");
        return -1;
    }
    u64 bar = ((u64)g_bar_hi << 32) | (u64)bar0;
    mmio_map(bar);
    g_regs = (volatile u8 *)(usize)bar;
    u64 cap = reg_rd64(NVME_REG_CAP);
    if (!cap)
    {
        klog("[nvme] no registers at %x\n", bar0);
        return -1;
    }
    reg_wr(NVME_REG_CC, 0);
    if (nvme_wait_ready(false) != 0)
    {
        klog("[nvme] controller would not reset\n");
        return -1;
    }
    reg_wr(NVME_REG_AQA, ((Q_DEPTH - 1) << 16) | (Q_DEPTH - 1));
    reg_wr64(NVME_REG_ASQ, (u64)(usize)g_asq);
    reg_wr64(NVME_REG_ACQ, (u64)(usize)g_acq);
    g_cq_head[0] = 0;
    g_cq_phase[0] = 1;
    g_sq_tail[0] = 0;
    reg_wr(NVME_REG_CC, NVME_CC_EN | NVME_CC_CSS_NVM | NVME_CC_MPS | NVME_CC_AMS |
                              NVME_CC_IOSQES | NVME_CC_IOCQES);
    if (nvme_wait_ready(true) != 0)
    {
        klog("[nvme] controller never became ready\n");
        return -1;
    }

    NvmeCmd c;
    memset(&c, 0, sizeof c);
    c.cdw0 = (0x06u << 0) | (1u << 16); // identify, cid 1
    c.nsid = 0;
    c.prp1 = (u64)(usize)g_ident;
    c.cdw10 = 1; // controller
    if (nvme_cmd(NVME_ADMIN_QID, &c, 0) != 0)
    {
        klog("[nvme] identify controller failed\n");
        return -1;
    }
    u32 nn = *(u32 *)(g_ident + 516);
    if (nn)
        g_nsid = 1;

    memset(&c, 0, sizeof c);
    c.cdw0 = (0x06u << 0) | (2u << 16);
    c.nsid = g_nsid;
    c.prp1 = (u64)(usize)g_ident;
    c.cdw10 = 0; // namespace
    if (nvme_cmd(NVME_ADMIN_QID, &c, 0) != 0 || *(u64 *)(g_ident + 0) == 0)
    {
        klog("[nvme] identify namespace failed\n");
        return -1;
    }
    u64 nsze = *(u64 *)(g_ident + 0);
    u8 flbas = g_ident[26];
    u32 lba_shift = 9;
    u32 lbaf = flbas & 0x0F;
    u32 fmt = *(u32 *)(g_ident + 128 + lbaf * 4);
    if (((fmt >> 16) & 0xFF) >= 9)
        lba_shift = (fmt >> 16) & 0xFF;
    g_lba_size = 1u << lba_shift;
    g_sectors = (u32)(nsze * (u64)g_lba_size / 512);

    // one IO queue pair
    memset(&c, 0, sizeof c);
    c.cdw0 = (0x09u << 0) | (3u << 16); // set features, cid 3
    c.cdw10 = 0x07;                     // number of queues - 1
    u32 result = 0;
    if (nvme_cmd(NVME_ADMIN_QID, &c, &result) != 0)
    {
        klog("[nvme] io queue creation failed\n");
        return -1;
    }
    memset(&c, 0, sizeof c);
    c.cdw0 = (0x05u << 0) | (4u << 16); // create completion queue
    c.prp1 = (u64)(usize)g_icq;
    c.cdw10 = ((Q_DEPTH - 1) << 16) | NVME_IO_QID;
    c.cdw11 = 1; // physically contiguous, interrupt disabled
    if (nvme_cmd(NVME_ADMIN_QID, &c, 0) != 0)
    {
        klog("[nvme] create cq failed\n");
        return -1;
    }
    memset(&c, 0, sizeof c);
    c.cdw0 = (0x01u << 0) | (5u << 16); // create submission queue
    c.prp1 = (u64)(usize)g_isq;
    c.cdw10 = ((Q_DEPTH - 1) << 16) | NVME_IO_QID;
    c.cdw11 = (NVME_IO_QID << 16) | 1;
    if (nvme_cmd(NVME_ADMIN_QID, &c, 0) != 0)
    {
        klog("[nvme] create sq failed\n");
        return -1;
    }
    g_sq_tail[1] = 0;
    g_cq_head[1] = 0;
    g_cq_phase[1] = 1;
    g_ok = true;
    klog("[nvme] %u sectors, %u-byte blocks, nsid %u\n", g_sectors, g_lba_size, g_nsid);
    return 0;
}

bool nvme_present(void) { return g_ok; }
u32 nvme_capacity(void) { return g_sectors; }

// transfer a whole number of blocks, bouncing through a 4K aligned buffer so
// PRP1/PRP2 always stay page aligned
static int nvme_xfer(u32 lba512, u32 count512, void *buf, bool write)
{
    if (!g_ok)
        return -1;
    u8 *p = (u8 *)buf;
    u64 lba = (u64)lba512 * 512 / g_lba_size;
    u32 bytes_left = count512 * 512;
    while (bytes_left)
    {
        u32 chunk = bytes_left > sizeof g_bounce ? (u32)sizeof g_bounce : bytes_left;
        chunk -= chunk % g_lba_size;
        if (!chunk)
            chunk = g_lba_size;
        u32 blocks = chunk / g_lba_size;
        if (write)
            memcpy(g_bounce, p, chunk);
        NvmeCmd c;
        memset(&c, 0, sizeof c);
        c.cdw0 = (write ? 0x01u : 0x02u) << 0;
        c.nsid = g_nsid;
        c.prp1 = (u64)(usize)g_bounce;
        c.cdw10 = (u32)lba;
        c.cdw11 = (u32)(lba >> 32);
        c.cdw12 = blocks - 1;
        if (nvme_cmd(NVME_IO_QID, &c, 0) != 0)
            return -1;
        if (!write)
            memcpy(p, g_bounce, chunk);
        p += chunk;
        bytes_left -= chunk;
        lba += blocks;
    }
    return 0;
}

int nvme_read(u32 lba, u32 count, void *buf) { return nvme_xfer(lba, count, buf, false); }
int nvme_write(u32 lba, u32 count, const void *buf)
{
    return nvme_xfer(lba, count, (void *)buf, true);
}
void nvme_flush(void) {}
