import io

p = 'boot/efi.c'
s = io.open(p, encoding='utf-8').read()

start = s.index('static int gop_fb(')
end = s.index('static int pci_display(')
new = '''static int gop_fb(u64 *fb, u32 *w, u32 *h, u32 *pitch, u32 *bpp)
{
    EFI_GOP *gop = 0;
    if (g_bs->LocateProtocol(&g_gop_guid, 0, (void **)&gop) != 0 || !gop || !gop->ModeInfo)
        return -1;
    GOP_MODE *m = gop->ModeInfo;
    GOP_MODE_INFO *cur = m->Info;
    if (!cur)
        return -1;
    u32 want[3][2] = {{1280, 1024}, {1024, 768}, {800, 600}};
    for (int k = 0; k < 3 && !m->FrameBufferBase; k++)
        for (u32 i = 0; i < m->MaxMode; i++)
        {
            u64 sz = 0;
            GOP_MODE_INFO *c = 0;
            if (gop->QueryMode(gop, i, &sz, &c) != 0 || !c)
                continue;
            if (c->HorizontalResolution == want[k][0] && c->VerticalResolution == want[k][1] &&
                gop->SetMode(gop, i) == 0)
            {
                m = gop->ModeInfo;
                cur = m->Info;
                break;
            }
        }
    if (!m->FrameBufferBase || !cur)
        return -1;
    *fb = m->FrameBufferBase;
    *w = cur->HorizontalResolution;
    *h = cur->VerticalResolution;
    *pitch = cur->HorizontalResolution * 4;
    *bpp = 32;
    return 0;
}

'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('rewrote gop_fb')
