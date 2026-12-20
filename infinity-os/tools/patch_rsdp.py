import io

# --- loader: carry the firmware's ACPI RSDP into the kernel -----------------
p = 'boot/efi.c'
s = io.open(p, encoding='utf-8').read()
s = s.replace('''    u32 MemKb;
    u8 Pad[0x140 - 32];''', '''    u32 MemKb;
    u32 AcpiLo;
    u32 AcpiHi;
    u8 Pad[0x140 - 40];''', 1)

s = s.replace('''    bi->PayloadMem = PAYLOAD_ADDR;''', '''    {
        EFI_GUID acpi2 = {0x8868E871, 0xE4F1, 0x11D3, {0xBC, 0x22, 0x00, 0x80, 0xC7, 0x3C, 0x88, 0x81}};
        u8 *tbl = (u8 *)g_st->ConfigurationTable;
        for (u64 i = 0; i < g_st->NumberOfTableEntries; i++)
        {
            u8 *e = tbl + i * 24;
            EFI_GUID *g = (EFI_GUID *)e;
            if (g->Data1 == acpi2.Data1 && g->Data2 == acpi2.Data2 && g->Data3 == acpi2.Data3)
            {
                u64 rsdp = *(u64 *)(usize)(e + 16);
                bi->AcpiLo = (u32)rsdp;
                bi->AcpiHi = (u32)(rsdp >> 32);
                dbg_out("INFINITY stage: ACPI tables located ");
                break;
            }
        }
    }
    bi->PayloadMem = PAYLOAD_ADDR;''', 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# --- kernel side layout -----------------------------------------------------
p = 'include/bootinfo.h'
s = io.open(p, encoding='utf-8').read()
s = s.replace('''    u32 mem_kb;
    u8 pad[0x140 - 32];''', '''    u32 mem_kb;
    u32 acpi_lo;
    u32 acpi_hi;
    u8 pad[0x140 - 40];''', 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# --- nvme: use the RSDP the firmware handed over ----------------------------
p = 'src/nvme.c'
s = io.open(p, encoding='utf-8').read()
s = s.replace('''static u32 acpi_find_mcfg(void)
{
    for (u64 addr = 0x80000; addr < 0x1000000; addr += 16)
    {
        char *p = (char *)(usize)addr;''', '''static u32 mcfg_from_rsdp(u64 p_addr)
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
        if (t[0] == 'M' && t[1] == 'C' && t[2] == 'F' && t[3] == 'G')
            return (u32)(*(u64 *)(usize)(e + 44));
    }
    return 0;
}

static u32 acpi_find_mcfg(void)
{
    u64 handed = ((u64)g_boot.acpi_hi << 32) | g_boot.acpi_lo;
    if (handed)
    {
        u32 base = mcfg_from_rsdp(handed);
        if (base)
            return base;
    }
    for (u64 addr = 0x80000; addr < 0x1000000; addr += 16)
    {
        char *p = (char *)(usize)addr;''', 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('rsdp plumbed')
