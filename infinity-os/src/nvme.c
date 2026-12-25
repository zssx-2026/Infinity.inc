#include "kernel.h"
#include "bootinfo.h"
#include "nvme.h"

// ---------------------------------------------------------------- registers
#define R_CAP 0x00
#define R_VS 0x08
#define R_INTMS 0x0C
#define R_INTMC 0x10
#define R_CC 0x14
#define R_CSTS 0x1C
#define R_AQA 0x24
#define R_ASQ 0x28
#define R_ACQ 0x30

#define CC_EN 0x00000001u
#define CC_CSS_NVM 0x00000000u
#define CC_MPS_4K 0x00000000u
#define CC_IOSQES_64 0x00060000u
#define CC_IOCQES_16 0x00400000u
#define CSTS_RDY 0x00000001u
#define CSTS_CFS 0x00000002u

// ---------------------------------------------------------------- opcodes
#define OP_ADMIN_CREATE_SQ 0x01
#define OP_ADMIN_CREATE_CQ 0x05
#define OP_ADMIN_IDENTIFY 0x06
#define OP_IO_FLUSH 0x00
#define OP_IO_WRITE 0x01
#define OP_IO_READ 0x02

#define AQ_DEPTH 32
#define IO_DEPTH 8
#define ADMIN_QID 0
#define IO_QID 1
#define BLOCK 512u
#define BOUNCE 8192u

static volatile u8 *g_regs;
static u32 g_dstrd;
static u32 g_io_qsz = IO_DEPTH;
static bool g_ok;
static u32 g_sectors;

static u8 g_asq[AQ_DEPTH * 64] __attribute__((aligned(4096)));
static u8 g_acq[AQ_DEPTH * 16] __attribute__((aligned(4096)));
static u8 g_isq[IO_DEPTH * 64] __attribute__((aligned(4096)));
static u8 g_icq[IO_DEPTH * 16] __attribute__((aligned(4096)));
static u8 g_bounce[BOUNCE] __attribute__((aligned(4096)));
static u8 g_idbuf[4096] __attribute__((aligned(4096)));

static u32 g_aq_tail, g_aq_head;
static u32 g_aq_phase = 1;
static u32 g_sq_tail, g_cq_head;
static u32 g_cq_phase = 1;
static u16 g_cid;
static u32 g_stale_burst;

static inline u32 reg_rd(u32 off) { return *(volatile u32 *)(g_regs + off); }
static inline void reg_wr(u32 off, u32 v) { *(volatile u32 *)(g_regs + off) = v; }
static inline void reg_wr64(u32 off, u64 v)
{
    reg_wr(off, (u32)v);
    reg_wr(off + 4, (u32)(v >> 32));
}
static inline u32 ring_off(u32 qid, bool cq)
{
    return 0x1000 + ((2u * qid + (cq ? 1u : 0u)) << (2u + g_dstrd));
}

static void spin_ns(void)
{
    for (volatile u32 i = 0; i < 10000; i++)
        ;
}

static int wait_csts(u32 mask, int want)
{
    for (int i = 0; i < 2000000; i++)
    {
        u32 c = reg_rd(R_CSTS);
        if (((c & mask) != 0) == (want != 0))
            return 0;
        spin_ns();
    }
    return -1;
}

// ---------------------------------------------------------------- PCIe
static u64 g_ecam;
static int g_bus, g_dev, g_fn;

static u32 cfg_rd(int bus, int dev, int fn, u32 off)
{
    volatile u32 *p = (volatile u32 *)(g_ecam + (((u64)bus << 20) | ((u64)dev << 15) |
                                                  ((u64)fn << 12) | (off & 0xFFCu)));
    return *p;
}
static void cfg_wr(int bus, int dev, int fn, u32 off, u32 v)
{
    volatile u32 *p = (volatile u32 *)(g_ecam + (((u64)bus << 20) | ((u64)dev << 15) |
                                                 ((u64)fn << 12) | (off & 0xFFCu)));
    *p = v;
}

// MCFG carries the enhanced configuration base address; without it the whole
// modern x86 world uses 0xE0000000, which is also what the firmware here hands
// out, so that is the fallback.
static u64 find_ecam(void)
{
    u64 rsdp = boot_info() ? boot_info()->acpi_rsdp : 0;
    if (rsdp)
    {
        u8 *p = (u8 *)(usize)rsdp;
        u32 len = *(u32 *)(p + 20);
        u64 xsdt = (len >= 36) ? *(u64 *)(p + 24) : 0;
        if (xsdt)
        {
            u8 *t = (u8 *)(usize)xsdt;
            u32 tlen = *(u32 *)(t + 4);
            for (u32 off = 36; off + 8 <= tlen && off < 4096; off += 8)
            {
                u8 *sdt = (u8 *)(usize)(*(u64 *)(t + off));
                if (!sdt)
                    continue;
                if (sdt[0] == 'M' && sdt[1] == 'C' && sdt[2] == 'F' && sdt[3] == 'G')
                {
                    u64 base = *(u64 *)(sdt + 44);
                    klog("[nvme] mcfg base=%x\n", (u32)base);
                    if (base)
                        return base;
                }
            }
        }
    }
    klog("[nvme] mcfg missing, ecam default\n");
    return 0xE0000000ull;
}

static int pci_find(u64 *bar, u32 *bar_hi)
{
    for (int bus = 0; bus < 256; bus++)
        for (int dev = 0; dev < 32; dev++)
            for (int fn = 0; fn < 8; fn++)
            {
                u32 id = cfg_rd(bus, dev, fn, 0);
                if ((id & 0xFFFF) == 0xFFFF || id == 0)
                    continue;
                // class 01 / subclass 08 / prog-if 02 == NVM Express controller
                u32 cl = cfg_rd(bus, dev, fn, 8);
                if ((cl >> 24) != 0x01 || ((cl >> 16) & 0xFF) != 0x08 ||
                    ((cl >> 8) & 0xFF) != 0x02)
                    continue;
                u32 hdr = cfg_rd(bus, dev, fn, 0x0C);
                if (((hdr >> 16) & 0xFF) != 0)
                    continue;
                u32 lo = cfg_rd(bus, dev, fn, 0x10) & 0xFFFFFFF0u;
                u32 hi = cfg_rd(bus, dev, fn, 0x14);
                klog("[nvme] hit %x:%x.%x id=%x cl=%x\n", bus, dev, fn, id, cl);
                if (!lo && !hi)
                    continue;
                g_bus = bus;
                g_dev = dev;
                g_fn = fn;
                *bar = (u64)lo;
                *bar_hi = hi;
                if (hi)
                    *bar |= ((u64)hi << 32);
                // memory space decode + bus master
                u32 cmd = cfg_rd(bus, dev, fn, 0x04);
                cfg_wr(bus, dev, fn, 0x04, cmd | 0x6);
                return 0;
            }
    return -1;
}

// ---------------------------------------------------------------- queues
static void sqe_put(u8 *q, u32 idx, u8 opcode, u32 nsid, u64 prp1, u64 prp2, u32 cdw10,
                    u32 cdw11, u32 cdw12, u32 cdw13, u16 cid)
{
    u32 *e = (u32 *)(q + (usize)64 * idx);
    for (int i = 0; i < 16; i++)
        e[i] = 0;
    // DW0 opcode/cid, DW1 nsid, DW2-3 cdw2-3, DW4-5 mptr,
    // DW6-7 prp1, DW8-9 prp2, DW10.. cdw10..
    e[0] = opcode | (cid << 16);
    e[1] = nsid;
    e[6] = (u32)prp1;
    e[7] = (u32)(prp1 >> 32);
    e[8] = (u32)prp2;
    e[9] = (u32)(prp2 >> 32);
    e[10] = cdw10;
    e[11] = cdw11;
    e[12] = cdw12;
    e[13] = cdw13;
}

// A completion entry's fourth dword packs: bits 15:0 command id, bit 16 phase
// tag, bits 24:17 status code, 27:25 status type, 31 do-not-retry.
static int cq_poll(u8 *q, u32 *head, u32 *phase, u32 qid, u32 depth, u32 *result, u16 want_cid)
{
    for (u64 spin = 0; spin < 60000000ull; spin++)
    {
        volatile u32 *e = (volatile u32 *)(q + (usize)16 * (*head));
        u32 d3 = e[3];
        if (((d3 >> 16) & 1) == *phase)
        {
            u32 sc = (d3 >> 17) & 0xFFu;
            u32 cid = d3 & 0xFFFFu;
            u32 dw2 = e[2];
            (*head)++;
            if (*head >= depth)
            {
                *head = 0;
                *phase ^= 1;
            }
            *(volatile u32 *)(g_regs + ring_off(qid, true)) = *head;
            if (want_cid && cid != want_cid)
            {
                // a completion for a command already given up on: consume it
                // and keep waiting for ours, or every later command matches
                // the previous entry and results shift by one
                if (!g_stale_burst++)
                    klog("[nvme] drained late completion q=%x cid=%x wanted %x\n", qid, cid,
                         want_cid);
                continue;
            }
            g_stale_burst = 0;
            if (result)
                *result = e[0];
            if (sc)
                klog("[nvme] cq status q=%x cid=%x sc=%x sqhd=%x\n", qid, cid, sc,
                     dw2 & 0xFFFF);
            return (int)sc;
        }
    }
    klog("[nvme] cq timeout q=%x cid=%x head=%x phase=%x sqtail=%x\n", qid, want_cid, *head,
         *phase, g_sq_tail);
    return -1;
}

static int admin_cmd(u8 opcode, u32 nsid, u64 prp1, u32 cdw10, u32 cdw11, u32 *result)
{
    u16 cid = ++g_cid;
    u32 slot = g_aq_tail % AQ_DEPTH;
    sqe_put(g_asq, slot, opcode, nsid, prp1, 0, cdw10, cdw11, 0, 0, cid);
    g_aq_tail++;
    *(volatile u32 *)(g_regs + ring_off(ADMIN_QID, false)) = g_aq_tail % AQ_DEPTH;
    return cq_poll(g_acq, &g_aq_head, &g_aq_phase, ADMIN_QID, AQ_DEPTH, result, cid);
}

// ---------------------------------------------------------------- mmio map
// The boot page tables only cover what the loader knew about; a controller BAR
// can live far above it (0xc000000000 on q35/VMware). Build 2 MiB mapping
// entries for exactly the window the BAR needs and reload CR3.
static u64 *page_alloc(void)
{
    u8 *p = (u8 *)kmalloc(8192);
    if (!p)
        return NULL;
    for (usize i = 0; i < 8192; i++)
        p[i] = 0;
    return (u64 *)(usize)(((u64)(usize)p + 0xFFF) & ~0xFFFull);
}

static void mmio_map(u64 addr, u64 size)
{
    u64 cr3;
    __asm__ volatile("mov %%cr3, %0" : "=r"(cr3));
    u64 *pml4 = (u64 *)(usize)(cr3 & ~0xFFFull);
    u64 end = addr + size;
    for (u64 a = addr & ~0x1FFFFFull; a < end; a += 0x200000ull)
    {
        u64 i4 = (a >> 39) & 0x1FF, i3 = (a >> 30) & 0x1FF, i2 = (a >> 21) & 0x1FF;
        u64 *pdpt;
        if (!(pml4[i4] & 1))
        {
            pdpt = page_alloc();
            if (!pdpt)
                return;
            pml4[i4] = (u64)(usize)pdpt | 3;
        }
        else
            pdpt = (u64 *)(usize)(pml4[i4] & ~0xFFFull);
        u64 *pd;
        if (!(pdpt[i3] & 1))
        {
            pd = page_alloc();
            if (!pd)
                return;
            pdpt[i3] = (u64)(usize)pd | 3;
        }
        else if (pdpt[i3] & 0x80)
            continue; // already a 1 GiB page, larger than we need
        else
            pd = (u64 *)(usize)(pdpt[i3] & ~0xFFFull);
        pd[i2] = (a & ~0x1FFFFFull) | 0x9B;
    }
    __asm__ volatile("mov %0, %%cr3" ::"r"(cr3) : "memory");
}

// ---------------------------------------------------------------- init
static int controller_start(void)
{
    u32 cc = reg_rd(R_CC);
    if (cc & CC_EN)
    {
        reg_wr(R_CC, cc & ~CC_EN);
        if (wait_csts(CSTS_RDY, 0) != 0)
        {
            klog("[nvme] rdy stuck\n");
            return -1;
        }
    }
    reg_wr(R_INTMS, 0xFFFFFFFFu);
    reg_wr(R_AQA, ((AQ_DEPTH - 1) << 16) | (AQ_DEPTH - 1));
    reg_wr64(R_ASQ, (u64)(usize)g_asq);
    reg_wr64(R_ACQ, (u64)(usize)g_acq);
    g_aq_tail = g_aq_head = 0;
    g_aq_phase = 1;
    g_cid = 0;
    reg_wr(R_CC, CC_CSS_NVM | CC_MPS_4K | CC_IOSQES_64 | CC_IOCQES_16 | CC_EN);
    if (wait_csts(CSTS_RDY, 1) != 0)
    {
        klog("[nvme] enable timeout csts=%x\n", reg_rd(R_CSTS));
        return -2;
    }
    return 0;
}

static int create_queues(void)
{
    u32 cap = reg_rd(R_CAP);
    u32 mqes = (cap & 0xFFFF) + 1;
    g_io_qsz = mqes < IO_DEPTH ? mqes : IO_DEPTH;
    if (g_io_qsz < 2)
        return -1;

    u32 r = 0;
    // The queue's own physical base goes in PRP1; PC=1 marks it contiguous.
    if (admin_cmd(OP_ADMIN_CREATE_CQ, 0, (u64)(usize)g_icq, ((g_io_qsz - 1) << 16) | IO_QID,
                  0x1, &r) != 0)
    {
        klog("[nvme] create cq failed\n");
        return -2;
    }
    if (admin_cmd(OP_ADMIN_CREATE_SQ, 0, (u64)(usize)g_isq, ((g_io_qsz - 1) << 16) | IO_QID,
                  (IO_QID << 16) | 0x1, &r) != 0)
    {
        klog("[nvme] create sq failed\n");
        return -3;
    }
    g_sq_tail = 0;
    g_cq_head = 0;
    g_cq_phase = 1;
    return 0;
}

static int identify_ns(void)
{
    for (usize i = 0; i < sizeof g_idbuf; i++)
        g_idbuf[i] = 0;
    if (admin_cmd(OP_ADMIN_IDENTIFY, 1, (u64)(usize)g_idbuf, 0x00, 0, NULL) != 0)
    {
        klog("[nvme] identify ns failed\n");
        return -1;
    }
    u64 nsze = *(u64 *)&g_idbuf[0];
    u8 flbas = g_idbuf[26] & 0x0F;
    u32 lbaf = *(u32 *)&g_idbuf[128 + 4 * flbas];
    u32 lbads = (lbaf >> 16) & 0xFF;
    klog("[nvme] nsze=%x lbads=%x flbas=%x\n", (u32)nsze, lbads, flbas);
    if (!nsze)
        return -2;
    if (lbads != 9)
    {
        klog("[nvme] unsupported block size\n");
        return -3;
    }
    g_sectors = (u32)(nsze > 0xFFFFFFFFull ? 0xFFFFFFFFull : nsze);
    return 0;
}

bool nvme_present(void) { return g_ok; }
u32 nvme_capacity(void) { return g_sectors; }

int nvme_init(void)
{
    g_ok = false;
    g_sectors = 0;
    if (!boot_info() || !boot_info()->acpi_rsdp)
        klog("[nvme] no acpi handoff\n");
    g_ecam = find_ecam();
    u64 bar = 0;
    u32 bar_hi = 0;
    if (pci_find(&bar, &bar_hi) != 0)
    {
        klog("[nvme] no controller\n");
        return -1;
    }
    u32 limit_mib = boot_info() ? boot_info()->mmio_max_mib : 0;
    if (limit_mib && bar + 0x20000ull > ((u64)limit_mib << 20))
    {
        klog("[nvme] mapping bar %x above boot map\n", (u32)(bar >> 32));
        mmio_map(bar, 0x20000);
    }
    g_regs = (volatile u8 *)(usize)bar;
    u32 cap = reg_rd(R_CAP);
    g_dstrd = (cap >> 32) & 0x0F;
    klog("[nvme] bar=%x hi=%x cap=%x dstrd=%x\n", (u32)bar, bar_hi, cap & 0xFFFF, g_dstrd);
    if (!(cap & 0xFFFF))
    {
        klog("[nvme] no doorbells\n");
        return -3;
    }
    if (controller_start() != 0)
        return -4;
    {
        for (usize i = 0; i < sizeof g_idbuf; i++)
            g_idbuf[i] = 0;
        int idr = admin_cmd(OP_ADMIN_IDENTIFY, 0, (u64)(usize)g_idbuf, 0x01, 0, NULL);
        klog("[nvme] identify ctrl=%d mn=%.8s\n", idr, (char *)&g_idbuf[24]);
        if (idr != 0)
            return -5;
    }
    if (create_queues() != 0)
        return -5;
    if (identify_ns() != 0)
        return -6;
    g_ok = true;
    klog("[nvme] %u sectors, %u-byte blocks, qsz %u\n", g_sectors, BLOCK, g_io_qsz);
    return 0;
}

// ---------------------------------------------------------------- io
static int io_cmd(bool write, u64 lba, u32 nbytes)
{
    u32 nlb = nbytes / BLOCK;
    if (!nlb || nlb > 0x10000u)
        return -1;
    u16 cid = ++g_cid;
    u32 idx = g_sq_tail % g_io_qsz;
    u64 prp2 = nbytes > 4096 ? (u64)(usize)(g_bounce + 4096) : 0;
    sqe_put(g_isq, idx, write ? OP_IO_WRITE : OP_IO_READ, 1, (u64)(usize)g_bounce, prp2,
            (u32)lba, (u32)(lba >> 32), (nlb - 1) & 0xFFFFu, 0, cid);
    g_sq_tail++;
    *(volatile u32 *)(g_regs + ring_off(IO_QID, false)) = g_sq_tail % g_io_qsz;
    return cq_poll(g_icq, &g_cq_head, &g_cq_phase, IO_QID, g_io_qsz, NULL, cid);
}

int nvme_read(u32 lba, u32 count, void *buf)
{
    if (!g_ok)
        return -1;
    u8 *out = buf;
    while (count)
    {
        u32 n = count * BLOCK > BOUNCE ? BOUNCE / BLOCK : count;
        if (io_cmd(false, lba, n * BLOCK) != 0)
            return -1;
        for (u32 i = 0; i < n * BLOCK; i++)
            out[i] = g_bounce[i];
        out += n * BLOCK;
        lba += n;
        count -= n;
    }
    return 0;
}

int nvme_write(u32 lba, u32 count, const void *buf)
{
    if (!g_ok)
        return -1;
    const u8 *in = buf;
    while (count)
    {
        u32 n = count * BLOCK > BOUNCE ? BOUNCE / BLOCK : count;
        for (u32 i = 0; i < n * BLOCK; i++)
            g_bounce[i] = in[i];
        if (io_cmd(true, lba, n * BLOCK) != 0)
            return -1;
        in += n * BLOCK;
        lba += n;
        count -= n;
    }
    return 0;
}

void nvme_flush(void)
{
    if (!g_ok)
        return;
    u16 cid = ++g_cid;
    u32 idx = g_sq_tail % g_io_qsz;
    sqe_put(g_isq, idx, OP_IO_FLUSH, 0xFFFFFFFFu, 0, 0, 0, 0, 0, 0, cid);
    g_sq_tail++;
    *(volatile u32 *)(g_regs + ring_off(IO_QID, false)) = g_sq_tail % g_io_qsz;
    cq_poll(g_icq, &g_cq_head, &g_cq_phase, IO_QID, g_io_qsz, NULL, cid);
}
