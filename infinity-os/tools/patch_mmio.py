import io

p = 'src/nvme.c'
s = io.open(p, encoding='utf-8').read()

helper = '''static u64 g_pdpt_mmio[512] __attribute__((aligned(4096)));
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

'''
s = s.replace('static u32 g_bar_hi;', 'static u32 g_bar_hi;\n\n' + helper, 1)
s = s.replace('    g_regs = (volatile u8 *)(((u64)g_bar_hi << 32) | (u64)bar0);',
              '    u64 bar = ((u64)g_bar_hi << 32) | (u64)bar0;\n'
              '    mmio_map(bar);\n'
              '    g_regs = (volatile u8 *)(usize)bar;', 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('mmio_map added')
