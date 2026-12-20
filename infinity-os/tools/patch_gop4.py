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
    if (!cur || !m->FrameBufferBase || !cur->HorizontalResolution || !cur->VerticalResolution)
        return -1;
    *fb = m->FrameBufferBase;
    *w = cur->HorizontalResolution;
    *h = cur->VerticalResolution;
    *pitch = m->FrameBufferSize / cur->VerticalResolution;
    if (*pitch < *w * 4)
        *pitch = *w * 4;
    *bpp = 32;
    return 0;
}

'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('gop_fb uses the current mode only')
