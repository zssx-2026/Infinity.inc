import io

p = 'boot/efi.c'
s = io.open(p, encoding='utf-8').read()

helpers = r'''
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
                    *fb = bar0;
                    *w = 1280;
                    *h = 800;
                    *pitch = 1280 * 4;
                    *bpp = 32;
                    return 0;
                }
                if (vendor == 0x15AD && device >= 0x0405)
                {
                    u32 bar0 = pci_read32((u8)bus, (u8)dev, (u8)fn, 0x10) & 0xFFFFFFF0u;
                    u32 bar1 = pci_read32((u8)bus, (u8)dev, (u8)fn, 0x14) & 0xFFFFFFF0u;
                    if (!bar0 || !bar1)
                        continue;
                    volatile u32 *regs = (volatile u32 *)bar0;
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
                    *fb = (u64)bar1 + voff;
                    *w = vw;
                    *h = vh;
                    *bpp = vbpp;
                    *pitch = vpitch ? vpitch : vw * (vbpp / 8);
                    return 0;
                }
            }
    return -1;
}

'''

s = s.replace('EFI_STATUS EFIAPI efi_main(EFI_HANDLE image, EFI_SYSTEM_TABLE *st)',
              helpers + 'EFI_STATUS EFIAPI efi_main(EFI_HANDLE image, EFI_SYSTEM_TABLE *st)', 1)

start = s.index('    EFI_GOP *gop = NULL;')
end = s.index('    BootInfo *bi = (BootInfo *)INFO_ADDR;')
body = r'''    ser_out("INFINITY UEFI loader\n");

    g_conout = *(void **)((u8 *)st + 72);

    if (blob_init(image) != 0)
    {
        ser_out("no image blob\n");
        return 5;
    }

    u64 fbv = 0;
    u32 fw = 0, fh = 0, fpitch = 0, fbpp = 0;
    int have_fb = pci_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
    ser_hex("fb", (long)fbv);
    ser_hex("fww", (long)fw);
    ser_hex("fhh", (long)fh);

    int klen = fat_read(g_blob, g_blob_len, "KERNEL  BIN", (u8 *)KERNEL_ADDR, 0x800000);
    int plen = fat_read(g_blob, g_blob_len, "PAYLOAD BIN", (u8 *)PAYLOAD_ADDR, 0x4000000);
    ser_hex("kern", klen);
    ser_hex("pay", plen);
    if (klen <= 0 || plen <= 0)
        return 6;

'''
s = s[:start] + body + s[end:]

s = s.replace('''    bi->Magic = 0x494E4649u;
    bi->FbAddr = (u32)fb;
    bi->FbWidth = w;
    bi->FbHeight = h;
    bi->FbPitch = pitch;
    bi->FbBpp = 32;''', '''    bi->Magic = 0x494E4649u;
    bi->FbAddr = (u32)fbv;
    bi->FbWidth = have_fb ? fw : 1024;
    bi->FbHeight = have_fb ? fh : 768;
    bi->FbPitch = have_fb ? fpitch : 1024 * 4;
    bi->FbBpp = have_fb ? (fbpp ? fbpp : 32) : 32;''')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('patched ok')
