// Infinity OS - UEFI loader (PCI/EFI application, no third-party runtime).
// Sets a 1280x1024 GOP mode, loads kernel.bin/payload.bin from the EFI system
// partition, prepares the boot info block, exits boot services, enables long
// mode with an identity map and jumps to the kernel.

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;

#define NULL ((void *)0)
#define EFIAPI __attribute__((ms_abi))

typedef u64 EFI_STATUS;
typedef void *EFI_HANDLE;
typedef u16 CHAR16;

typedef struct
{
    u64 Signature;
    u32 Revision;
    u32 HeaderSize;
    u32 CRC32;
    u32 Reserved;
} EFI_TABLE_HEADER;

typedef struct
{
    u64 Revision;
    EFI_STATUS(EFIAPI *OpenVolume)(void *self, void **root);
} EFI_SIMPLE_FILESYSTEM;

typedef struct EFI_FILE
{
    u64 Revision;
    EFI_STATUS(EFIAPI *Open)(struct EFI_FILE *self, struct EFI_FILE **out, CHAR16 *name,
                             u64 mode, u64 attr);
    EFI_STATUS(EFIAPI *Close)(struct EFI_FILE *self);
    EFI_STATUS(EFIAPI *Delete)(struct EFI_FILE *self);
    EFI_STATUS(EFIAPI *Read)(struct EFI_FILE *self, u64 *size, void *buf);
    EFI_STATUS(EFIAPI *Write)(struct EFI_FILE *self, u64 *size, void *buf);
    EFI_STATUS(EFIAPI *GetPosition)(struct EFI_FILE *self, u64 *pos);
    EFI_STATUS(EFIAPI *SetPosition)(struct EFI_FILE *self, u64 pos);
    EFI_STATUS(EFIAPI *GetInfo)(struct EFI_FILE *self, void *guid, u64 *size, void *buf);
    EFI_STATUS(EFIAPI *SetInfo)(struct EFI_FILE *self, void *guid, u64 size, void *buf);
    EFI_STATUS(EFIAPI *Flush)(struct EFI_FILE *self);
} EFI_FILE;

typedef struct
{
    u32 Version;
    u32 HorizontalResolution;
    u32 VerticalResolution;
    u32 PixelFormat;
} GOP_MODE_INFO;

typedef struct
{
    u32 MaxMode;
    u32 Mode;
    GOP_MODE_INFO *Info;
    u64 SizeOfInfo;
    u64 FrameBufferBase;
    u64 FrameBufferSize;
} GOP_MODE;

typedef struct
{
    EFI_STATUS(EFIAPI *QueryMode)(void *self, u32 mode, u64 *info_size, GOP_MODE_INFO **info);
    EFI_STATUS(EFIAPI *SetMode)(void *self, u32 mode);
    EFI_STATUS(EFIAPI *Blt)(void *self, void *blt, u32 src_x, u32 src_y, u32 w, u32 h, u32 dx,
                            u32 dy);
    GOP_MODE *ModeInfo;
} EFI_GOP;

typedef struct
{
    EFI_TABLE_HEADER Hdr;
    void *RaiseTPL;
    void *RestoreTPL;
    EFI_STATUS(EFIAPI *AllocatePages)(u32 type, u64 mem_type, u64 pages, u64 *addr);
    EFI_STATUS(EFIAPI *FreePages)(u64 addr, u64 pages);
    EFI_STATUS(EFIAPI *GetMemoryMap)(u64 *size, void *map, u64 *key, u64 *desc_size,
                                     u32 *desc_ver);
    EFI_STATUS(EFIAPI *AllocatePool)(u64 pool_type, u64 size, void **buf);
    EFI_STATUS(EFIAPI *FreePool)(void *buf);
    void *CreateEvent;
    void *SetTimer;
    void *WaitForEvent;
    void *SignalEvent;
    void *CloseEvent;
    void *CheckEvent;
    void *InstallProtocolInterface;
    void *ReinstallProtocolInterface;
    void *UninstallProtocolInterface;
    EFI_STATUS(EFIAPI *HandleProtocol)(EFI_HANDLE handle, void *guid, void **iface);
    void *Reserved;
    void *RegisterProtocolNotify;
    void *LocateHandle;
    void *LocateDevicePath;
    void *InstallConfigurationTable;
    void *LoadImage;
    void *StartImage;
    void *Exit;
    void *UnloadImage;
    EFI_STATUS(EFIAPI *ExitBootServices)(EFI_HANDLE image, u64 map_key);
    void *GetNextMonotonicCount;
    void *Stall;
    void *SetWatchdogTimer;
    void *ConnectController;
    void *DisconnectController;
    void *OpenProtocol;
    void *CloseProtocol;
    void *OpenProtocolInformation;
    void *ProtocolsPerHandle;
    EFI_STATUS(EFIAPI *LocateHandleBuffer)(u32 search_type, void *guid, u64 *count,
                                            EFI_HANDLE **buf);
    EFI_STATUS(EFIAPI *LocateProtocol)(void *guid, void *reg, void **iface);
} EFI_BOOT_SERVICES;

typedef struct
{
    EFI_TABLE_HEADER Hdr;
    CHAR16 *FirmwareVendor;
    u32 FirmwareRevision;
    EFI_HANDLE ConsoleInHandle;
    void *ConIn;
    EFI_HANDLE ConsoleOutHandle;
    void *ConOut;
    EFI_HANDLE StdErrHandle;
    void *StdErr;
    void *RuntimeServices;
    EFI_BOOT_SERVICES *BootServices;
    u64 NumberOfTableEntries;
    void *ConfigurationTable;
} EFI_SYSTEM_TABLE;

typedef struct
{
    u32 Data1;
    u16 Data2;
    u16 Data3;
    u8 Data4[8];
} EFI_GUID;

static inline void io_outb(u16 port, u8 v)
{
    __asm__ __volatile__("outb %0, %1" ::"a"(v), "Nd"(port));
}
static void ser_out(const char *s)
{
    for (; *s; s++)
    {
        if (*s == 10)
            io_outb(0x3F8, 13);
        io_outb(0x3F8, (u8)*s);
    }
}
static void ser_hex(const char *tag, long v)
{
    ser_out(tag);
    ser_out("=0x");
    char t[16];
    int n = 0;
    unsigned long u = (unsigned long)v;
    if (!u)
        t[n++] = '0';
    while (u)
    {
        unsigned d = u & 15;
        t[n++] = (char)(d < 10 ? '0' + d : 'a' + d - 10);
        u >>= 4;
    }
    char b[20];
    int i = 0;
    while (n)
        b[i++] = t[--n];
    b[i++] = 10;
    b[i] = 0;
    ser_out(b);
}
extern u64 efi_call3(void *fn, u64 a, u64 b, u64 c);
extern u64 efi_call4(void *fn, u64 a, u64 b, u64 c, u64 d);
static void *g_conout;
// Console output goes to the serial port only: the Simple Text Output vtable
// layout differs between firmware builds and dispatching through a wrong slot
// faults with #UD on EDK2 before the kernel ever runs.
static void dbg_out(const char *s)
{
    ser_out(s);
}
static void dbg_hex(const char *tag, long v)
{
    char b[32];
    int i = 0;
    while (tag[i] && i < 16)
        b[i] = tag[i], i++;
    b[i++] = '=';
    b[i++] = '0';
    b[i++] = 'x';
    char t[16];
    int n = 0;
    unsigned long u = (unsigned long)v;
    if (!u)
        t[n++] = '0';
    while (u)
    {
        unsigned d = u & 15;
        t[n++] = (char)(d < 10 ? '0' + d : 'a' + d - 10);
        u >>= 4;
    }
    while (n)
        b[i++] = t[--n];
    b[i++] = 10;
    b[i] = 0;
    dbg_out(b);
}

static EFI_GUID g_loaded_image_guid = {0x5B1B31A1,
                                       0x9562,
                                       0x11d2,
                                       {0x8E, 0x3F, 0x00, 0xA0, 0xC9, 0x69, 0x72, 0x3B}};
static EFI_GUID g_sfs_guid = {0x964E5B22,
                              0x6459,
                              0x11d2,
                              {0x8E, 0x39, 0x00, 0xA0, 0xC9, 0x69, 0x72, 0x3B}};
static EFI_GUID g_gop_guid = {0x9042A9DE,
                              0x23DC,
                              0x4A38,
                              {0x96, 0xFB, 0x7A, 0xDE, 0xD0, 0x80, 0x51, 0x6A}};
static EFI_GUID g_file_info_guid = {0x09576E92,
                                    0x6D3F,
                                    0x11d2,
                                    {0x8E, 0x39, 0x00, 0xA0, 0xC9, 0x69, 0x72, 0x3B}};

typedef struct
{
    u32 Magic;
    u32 FbAddr;
    u32 FbWidth;
    u32 FbHeight;
    u32 FbPitch;
    u32 FbBpp;
    u32 BootDrive;
    u32 MemKb;
    u8 Pad[0x140 - 32];
    u16 E820Count;
    u16 Pad2;
    u32 E820Addr;
    u32 PayloadLba;
    u32 PayloadLen;
    u32 PayloadMem;
    u32 HeapFloor;
    u64 AcpiRsdp;
    u32 MmioMaxMib;
    u32 Rsvd2;
} BootInfo;

#define INFO_ADDR 0x7000
#define KERNEL_ADDR 0x100000
#define PAYLOAD_ADDR 0x2000000

static u64 g_image_handle;
static EFI_SYSTEM_TABLE *g_st;
static EFI_BOOT_SERVICES *g_bs;

static CHAR16 *widen(const char *s, CHAR16 *out, int cap)
{
    int i = 0;
    while (s[i] && i < cap - 1)
    {
        out[i] = (CHAR16)(u8)s[i];
        i++;
    }
    out[i] = 0;
    return out;
}

static void *mem_copy(void *dst, const void *src, u64 n)
{
    u8 *d = (u8 *)dst;
    const u8 *s = (const u8 *)src;
    for (u64 i = 0; i < n; i++)
        d[i] = s[i];
    return dst;
}

static int load_file(const char *name, u8 *dest)
{
    u8 *li = NULL;
    if (g_bs->HandleProtocol((EFI_HANDLE)g_image_handle, &g_loaded_image_guid, (void **)&li) != 0 || !li)
        return -1;
    EFI_HANDLE dev = *(EFI_HANDLE *)(li + 24);
    EFI_SIMPLE_FILESYSTEM *sfs = NULL;
    if (g_bs->HandleProtocol(dev, &g_sfs_guid, (void **)&sfs) != 0 || !sfs)
        return -2;
    EFI_FILE *root = NULL;
    if (sfs->OpenVolume(sfs, (void **)&root) != 0 || !root)
        return -3;
    CHAR16 wname[64];
    for (int i = 0; i < 63 && name[i]; i++)
        wname[i] = (CHAR16)(u8)name[i];
    wname[name[0] ? 0 : 0] = wname[0];
    int n = 0;
    while (name[n] && n < 63)
        n++;
    wname[n] = 0;
    EFI_FILE *f = NULL;
    if (root->Open(root, &f, wname, 1, 0) != 0 || !f)
    {
        root->Close(root);
        return -4;
    }
    u8 info[512];
    u64 isz = sizeof info;
    u64 size = 0;
    if (f->GetInfo(f, &g_file_info_guid, &isz, info) == 0)
        size = *(u64 *)(info + 8);
    if (!size)
    {
        f->Close(f);
        root->Close(root);
        return -5;
    }
    u64 got = size;
    EFI_STATUS r = f->Read(f, &got, dest);
    f->Close(f);
    root->Close(root);
    return r == 0 ? (int)got : -1;
}

// The loader is shipped as one blob: this PE image, then kernel.bin and
// payload.bin, with a 32-byte trailer describing the parts.
static u8 *g_blob;
static u64 g_blob_len;

static int blob_init(EFI_HANDLE image)
{
    u8 *li = NULL;
    if (g_bs->HandleProtocol(image, &g_loaded_image_guid, (void **)&li) != 0 || !li)
        return -1;
    g_blob = *(u8 **)(li + 64);
    g_blob_len = *(u64 *)(li + 72);
    if (!g_blob || g_blob_len < 64)
        return -1;
    return 0;
}

static u32 blob_u32(const u8 *p) { return (u32)p[0] | ((u32)p[1] << 8) | ((u32)p[2] << 16) | ((u32)p[3] << 24); }

static u64 g_pml4[512] __attribute__((aligned(4096)));
static u64 g_pdpt[2][512] __attribute__((aligned(4096)));
static u64 g_pd[4][512] __attribute__((aligned(4096)));

// The kernel runs with this identity map for its whole life, so it has to
// cover device MMIO above 4 GiB: NVMe BARs sit at 0xc000000000 (768 GiB) on
// q35/VMware. 4 GiB of RAM is mapped with 2 MiB pages, the rest with 1 GiB
// pages marked uncached, which is what device registers need.
static int has_1g_pages(void)
{
    u32 a, b, c, d;
    __asm__ __volatile__("cpuid" : "=a"(a), "=b"(b), "=c"(c), "=d"(d) : "a"(0x80000001u));
    (void)a;
    (void)b;
    (void)c;
    return (int)((d >> 26) & 1);
}

static void build_page_tables(void)
{
    for (int i = 0; i < 512; i++)
        g_pml4[i] = 0;
    for (int i = 0; i < 4; i++)
        for (int j = 0; j < 512; j++)
            g_pd[i][j] = ((u64)(i * 512 + j) << 21) | 0x83;
    for (int p = 0; p < 2; p++)
        for (int j = 0; j < 512; j++)
            g_pdpt[p][j] = (((u64)p * 512 + j) << 30) | 0x9B;
    for (int i = 0; i < 4; i++)
        g_pdpt[0][i] = ((u64)(u64)&g_pd[0][0] + (u64)i * 4096) | 3;
    g_pml4[0] = (u64)(u64)&g_pdpt[0][0] | 3;
    if (has_1g_pages())
        g_pml4[1] = (u64)(u64)&g_pdpt[1][0] | 3;
    else
        for (int j = 4; j < 512; j++)
            g_pdpt[0][j] = 0;
}

__attribute__((noreturn)) static void jump_to_kernel(u64 info_addr)
{
    build_page_tables();
    __asm__ volatile("cli\n"
                     "mov %0, %%cr3\n"
                     "mov %%cr4, %%rax\n"
                     "or $0x20, %%rax\n"
                     "mov %%rax, %%cr4\n"
                     "mov $0xC0000080, %%ecx\n"
                     "rdmsr\n"
                     "or $0x100, %%eax\n"
                     "wrmsr\n"
                     "mov %%cr0, %%rax\n"
                     "bts $31, %%rax\n"
                     "bts $0, %%rax\n"
                     "btr $2, %%rax\n"
                     "btr $3, %%rax\n"
                     "mov %%rax, %%cr0\n"
                     "mov %1, %%rdi\n"
                     "mov $0x100000, %%rax\n"
                     "jmp *%%rax\n"
                     :
                     : "r"((u64)(u64)&g_pml4[0]), "r"(info_addr)
                     : "rax", "rcx", "rdx", "memory");
    for (;;)
        ;
}


static inline u8 io_inb(u16 p)
{
    u8 v;
    __asm__ __volatile__("inb %1, %0" : "=a"(v) : "Nd"(p));
    return v;
}
static inline u16 io_inw(u16 p)
{
    u16 v;
    __asm__ __volatile__("inw %1, %0" : "=a"(v) : "Nd"(p));
    return v;
}
static inline void io_outw(u16 p, u16 v)
{
    __asm__ __volatile__("outw %0, %1" ::"a"(v), "Nd"(p));
}
static inline u32 io_inl(u16 p)
{
    u32 v;
    __asm__ __volatile__("inl %1, %0" : "=a"(v) : "Nd"(p));
    return v;
}
static inline void io_outl(u16 p, u32 v)
{
    __asm__ __volatile__("outl %0, %1" ::"a"(v), "Nd"(p));
}

static u32 pci_read32(u8 bus, u8 dev, u8 fn, u32 reg)
{
    io_outl(0xCF8, 0x80000000u | ((u32)bus << 16) | ((u32)dev << 11) | ((u32)fn << 8) | (reg & 0xFC));
    return io_inl(0xCFC);
}

/* minimal FAT16 reader: the loader image is an El Torito FAT volume holding
   kernel.bin and payload.bin, so no firmware file protocol is needed. */
static int fat_read(const u8 *vol, u64 len, const char *name11, u8 *dest, u64 cap)
{
    if (len < 512 || vol[510] != 0x55 || vol[511] != 0xAA)
        return -1;
    u32 bps = *(const u16 *)(vol + 11);
    u32 spc = vol[13];
    u32 rsvd = *(const u16 *)(vol + 14);
    u32 nfat = vol[16];
    u32 rootent = *(const u16 *)(vol + 17);
    u32 fatsz = *(const u16 *)(vol + 22);
    u32 totsec = *(const u16 *)(vol + 19) ? *(const u16 *)(vol + 19) : *(const u32 *)(vol + 32);
    if (!bps || !spc || !fatsz || !nfat)
        return -1;
    u64 fat_off = (u64)rsvd * bps;
    u64 root_off = fat_off + (u64)nfat * fatsz * bps;
    u32 root_secs = (rootent * 32 + bps - 1) / bps;
    u64 data_off = root_off + (u64)root_secs * bps;
    if (data_off > len || (u64)totsec * bps > len + bps)
        return -1;
    for (u32 i = 0; i < rootent; i++)
    {
        const u8 *e = vol + root_off + (u64)i * 32;
        if (e[0] == 0)
            break;
        if (e[0] == 0xE5 || (e[11] & 0x18))
            continue;
        int same = 1;
        for (int k = 0; k < 11; k++)
            if (e[k] != (u8)name11[k])
                same = 0;
        if (!same)
            continue;
        u32 cl = *(const u16 *)(e + 26);
        u32 size = *(const u32 *)(e + 28);
        if (size > cap)
            size = (u32)cap;
        u64 done = 0;
        while (cl >= 2 && cl < 0xFFF8 && done < size)
        {
            u64 off = data_off + (u64)(cl - 2) * spc * bps;
            if (off + (u64)spc * bps > len)
                break;
            u64 n = (u64)spc * bps;
            if (n > size - done)
                n = size - done;
            mem_copy(dest + done, vol + off, n);
            done += n;
            cl = *(const u16 *)(vol + fat_off + (u64)cl * 2);
        }
        return (int)done;
    }
    return -1;
}

/* find the display adapter and its linear framebuffer without any firmware
   graphics protocol: bochs/QEMU VBE and VMware SVGA-II are handled directly. */
// Graphics Output Protocol is the portable path: every UEFI (VMware, EDK2,
// OVMF, real firmware) drives its display through it, while the PCI probe
// below only knows the two emulated cards we test with.
static int gop_display(u64 *fb, u32 *w, u32 *h, u32 *pitch, u32 *bpp)
{
    if (!g_bs || !g_bs->LocateProtocol)
        return -1;
    void *iface = NULL;
    EFI_STATUS st = g_bs->LocateProtocol(&g_gop_guid, NULL, &iface);
    ser_hex("gopst", (long)st);
    if (st != 0 || !iface)
        return -1;
    EFI_GOP *gop = (EFI_GOP *)iface;
    if (!gop->ModeInfo)
        return -2;
    ser_hex("gopmax", (long)gop->ModeInfo->MaxMode);

    u32 pick = 0xFFFFFFFF, bw = 0, bh = 0, best = 0;
    for (u32 i = 0; i < gop->ModeInfo->MaxMode; i++)
    {
        u64 isz = 0;
        GOP_MODE_INFO *inf = NULL;
        if (gop->QueryMode(gop, i, &isz, &inf) != 0 || !inf)
            continue;
        if (inf->PixelFormat != 0 && inf->PixelFormat != 1 && inf->PixelFormat != 2)
            continue;
        u32 mw = inf->HorizontalResolution, mh = inf->VerticalResolution;
        if (mw < 640 || mh < 480 || mw > 1920 || mh > 1200)
            continue;
        if (mw == 1280 && mh == 1024)
        {
            pick = i;
            bw = mw;
            bh = mh;
            best = inf->PixelFormat;
            break;
        }
        if (mw * mh > bw * bh)
        {
            pick = i;
            bw = mw;
            bh = mh;
            best = inf->PixelFormat;
        }
    }
    if (pick == 0xFFFFFFFF)
        return -3;
    if (gop->SetMode(gop, pick) != 0)
        return -4;
    u64 base = gop->ModeInfo->FrameBufferBase;
    if (!base)
        return -5;
    *fb = base;
    *w = bw;
    *h = bh;
    *pitch = (u32)(gop->ModeInfo->Info ? gop->ModeInfo->Info->HorizontalResolution * 4 : bw * 4);
    *bpp = best == 2 ? 24 : 32;
    ser_hex("gop", (long)base);
    ser_hex("gopw", (long)bw);
    ser_hex("goph", (long)bh);
    return 0;
}

static u64 find_rsdp(void)
{
    // 8868e871-e4f1-11d3-bc22-0080c73c8881 in little-endian GUID order
    static const u8 want[16] = {0x71, 0xE8, 0x68, 0x88, 0xF1, 0xE4, 0xD3, 0x11,
                                0xBC, 0x22, 0x00, 0x80, 0xC7, 0x3C, 0x88, 0x81};
    if (!g_st || !g_st->ConfigurationTable || !g_st->NumberOfTableEntries)
        return 0;
    u8 *ct = (u8 *)g_st->ConfigurationTable;
    for (u64 i = 0; i < g_st->NumberOfTableEntries; i++, ct += 24)
    {
        int same = 1;
        for (int k = 0; k < 16; k++)
            if (ct[k] != want[k])
            {
                same = 0;
                break;
            }
        if (same)
            return *(u64 *)(ct + 16);
    }
    return 0;
}

static int pci_display(u64 *fb, u32 *w, u32 *h, u32 *pitch, u32 *bpp)
{
    for (u32 bus = 0; bus < 8; bus++)
        for (u32 dev = 0; dev < 32; dev++)
            for (u32 fn = 0; fn < 2; fn++)
            {
                u32 id = pci_read32((u8)bus, (u8)dev, (u8)fn, 0);
                if ((id & 0xFFFF) == 0xFFFF || id == 0)
                    continue;
                u32 cls = pci_read32((u8)bus, (u8)dev, (u8)fn, 8) >> 24;
                if (cls != 3)
                    continue;
                u16 vendor = (u16)(id & 0xFFFF);
                u16 device = (u16)(id >> 16);
                io_outl(0xCF8, 0x80000000u | (bus << 16) | (dev << 11) | (fn << 8) | 0x04);
                u32 cmd = io_inl(0xCFC);
                io_outl(0xCFC, cmd | 0x7);
                if (vendor == 0x1234 && (device == 0x1111 || device == 0x1234))
                {
                    u32 bar0 = pci_read32((u8)bus, (u8)dev, (u8)fn, 0x10) & 0xFFFFFFF0u;
                    ser_hex("bar0", (long)bar0);
                    ser_hex("bar1", (long)pci_read32((u8)bus, (u8)dev, (u8)fn, 0x14));
                    ser_hex("bar2", (long)pci_read32((u8)bus, (u8)dev, (u8)fn, 0x18));
                    io_outw(0x1CE, 4);
                    io_outw(0x1CF, 0x00);
                    io_outw(0x1CE, 1);
                    io_outw(0x1CF, 1280);
                    io_outw(0x1CE, 2);
                    io_outw(0x1CF, 800);
                    io_outw(0x1CE, 3);
                    io_outw(0x1CF, 32);
                    io_outw(0x1CE, 4);
                    io_outw(0x1CF, 0x41);
                    if (!bar0)
                        bar0 = 0xE0000000u;
                    io_outw(0x1CE, 1);
                    ser_hex("rx", (long)io_inw(0x1CF));
                    io_outw(0x1CE, 2);
                    ser_hex("ry", (long)io_inw(0x1CF));
                    io_outw(0x1CE, 4);
                    ser_hex("re", (long)io_inw(0x1CF));
                    *fb = bar0;
                    *w = 1280;
                    *h = 800;
                    *pitch = 1280 * 4;
                    *bpp = 32;
                    return 0;
                }
                if (vendor == 0x15AD && device >= 0x0405)
                {
                    /* SVGA-II: BAR0 = I/O ports, BAR1 = register MMIO, BAR2 = framebuffer */
                    u32 bar0 = pci_read32((u8)bus, (u8)dev, (u8)fn, 0x10) & 0xFFFFFFF0u;
                    u32 bar1 = pci_read32((u8)bus, (u8)dev, (u8)fn, 0x14) & 0xFFFFFFF0u;
                    u32 bar2 = pci_read32((u8)bus, (u8)dev, (u8)fn, 0x18) & 0xFFFFFFF0u;
                    u32 reg_base = (bar1 && bar2) ? bar1 : bar0;
                    u32 fb_base = (bar1 && bar2) ? bar2 : bar0;
                    if (!reg_base)
                        continue;
                    volatile u32 *regs = (volatile u32 *)reg_base;
                    regs[0] = 1;
                    u32 en = regs[1];
                    if (!(en & 1))
                    {
                        regs[0] = 1;
                        regs[1] = 1;
                    }
                    regs[0] = 2;
                    u32 vw = regs[1];
                    regs[0] = 3;
                    u32 vh = regs[1];
                    regs[0] = 7;
                    u32 vbpp = regs[1];
                    regs[0] = 12;
                    u32 vpitch = regs[1];
                    regs[0] = 14;
                    u32 voff = regs[1];
                    if (vw < 320 || vh < 200 || vbpp < 16)
                        continue;
                    *fb = (u64)fb_base + voff;
                    *w = vw;
                    *h = vh;
                    *bpp = vbpp;
                    *pitch = vpitch ? vpitch : vw * (vbpp / 8);
                    return 0;
                }
            }
    return -1;
}

EFI_STATUS EFIAPI efi_main(EFI_HANDLE image, EFI_SYSTEM_TABLE *st)
{
    ser_out("EFI ENTRY\n");
    ser_hex("st", (long)st);
    ser_hex("sig", (long)(*(u64 *)st));
    ser_hex("bs", (long)(*(void **)((u8 *)st + 96)));
    {
        u8 *b = *(u8 **)((u8 *)st + 96);
        ser_hex("bslo", (long)(*(u32 *)(b + 0)));
        ser_hex("bshi", (long)(*(u32 *)(b + 4)));
        ser_hex("rtlo", (long)(*(u32 *)(*(u8 **)((u8 *)st + 88))));
        ser_hex("rthi", (long)(*(u32 *)(*(u8 **)((u8 *)st + 88) + 4)));
        ser_hex("vt32", (long)(((void **)b)[32]));
        ser_hex("hp16", (long)(((void **)b)[16]));
    }
    g_image_handle = (u64)image;
    g_st = st;
    g_bs = st->BootServices;

    ser_out("INFINITY UEFI loader\n");

    g_conout = *(void **)((u8 *)st + 72);

    if (blob_init(image) != 0)
    {
        ser_out("no image blob\n");
        return 5;
    }

    u64 fbv = 0;
    u32 fw = 0, fh = 0, fpitch = 0, fbpp = 0;
    int have_fb = gop_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
    if (!have_fb)
        have_fb = pci_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
    ser_hex("fb", (long)fbv);
    ser_hex("fww", (long)fw);
    ser_hex("fhh", (long)fh);

    int klen = load_file("kernel.bin", (u8 *)KERNEL_ADDR);
    int plen = load_file("payload.bin", (u8 *)PAYLOAD_ADDR);
    if (klen <= 0 || plen <= 0)
    {
        if (g_blob)
        {
            klen = fat_read(g_blob, g_blob_len, "KERNEL  BIN", (u8 *)KERNEL_ADDR, 0x800000);
            plen = fat_read(g_blob, g_blob_len, "PAYLOAD BIN", (u8 *)PAYLOAD_ADDR, 0x4000000);
        }
    }
    if (have_fb)
    {
        volatile u32 *test = (volatile u32 *)fbv;
        for (int i = 0; i < 200; i++)
            test[i] = 0xFF00FF00u;
        ser_hex("pix", (long)test[0]);
    }
    ser_hex("kern", klen);
    ser_hex("pay", plen);
    if (klen <= 0 || plen <= 0)
    {
        dbg_out("INFINITY ERROR: kernel/payload not found on the system partition ");
        return 6;
    }

    BootInfo *bi = (BootInfo *)INFO_ADDR;
    for (unsigned i = 0; i < sizeof(BootInfo); i++)
        ((u8 *)bi)[i] = 0;
    bi->Magic = 0x494E4649u;
    bi->FbAddr = (u32)fbv;
    bi->FbWidth = have_fb ? fw : 1024;
    bi->FbHeight = have_fb ? fh : 768;
    bi->FbPitch = have_fb ? fpitch : 1024 * 4;
    bi->FbBpp = have_fb ? (fbpp ? fbpp : 32) : 32;
    bi->BootDrive = 0x80;
    bi->PayloadLba = 1;
    bi->PayloadLen = (u32)plen;
    bi->PayloadMem = PAYLOAD_ADDR;
    bi->HeapFloor = PAYLOAD_ADDR + (u32)((plen + 0xFFFFF) & ~0xFFFFF);
    bi->AcpiRsdp = find_rsdp();
    bi->MmioMaxMib = has_1g_pages() ? 1048576u : 4096u;
    ser_hex("rsdp", (long)bi->AcpiRsdp);

    u64 map_size = 0, key = 0, desc_size = 0;
    u32 desc_ver = 0;
    g_bs->GetMemoryMap(&map_size, NULL, &key, &desc_size, &desc_ver);
    map_size += 4096;
    void *map = NULL;
    if (g_bs->AllocatePool(2, map_size, &map) != 0)
    {
        dbg_out("INFINITY ERROR: out of memory for the boot map ");
        return 2;
    }
    // firmware may move the memory map under us between the two calls, so a
    // rejected ExitBootServices has to be retried with a fresh key
    int exited = 0;
    for (int attempt = 0; attempt < 8 && !exited; attempt++)
    {
        map_size = 0;
        g_bs->GetMemoryMap(&map_size, NULL, &key, &desc_size, &desc_ver);
        map_size += 8192;
        if (g_bs->GetMemoryMap(&map_size, map, &key, &desc_size, &desc_ver) != 0)
            continue;
        if (g_bs->ExitBootServices(image, key) == 0)
            exited = 1;
    }
    if (!exited)
    {
        dbg_out("INFINITY ERROR: exit boot services rejected ");
        return 4;
    }

    jump_to_kernel(INFO_ADDR);
}
