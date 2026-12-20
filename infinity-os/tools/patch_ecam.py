import io

p = 'src/nvme.c'
s = io.open(p, encoding='utf-8').read()

old_start = s.index('static u32 pci_read(')
old_end = s.index('static int nvme_wait_ready(')
new = '''static u64 g_ecam;

static u32 acpi_find_mcfg(void)
{
    for (u64 addr = 0xF0000; addr < 0x100000; addr += 16)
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

'''
s = s[:old_start] + new + s[old_end:]

s = s.replace('''int nvme_init(void)
{
    u8 bus = 0, dev = 0, fn = 0;''','''int nvme_init(void)
{
    g_ecam = acpi_find_mcfg();
    if (!g_ecam)
        g_ecam = 0xE0000000ull;
    u8 bus = 0, dev = 0, fn = 0;''', 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ecam access added')
