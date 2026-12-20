import io

p = 'boot/efi.c'
s = io.open(p, encoding='utf-8').read()

helper = '''static int gop_fb(u64 *fb, u32 *w, u32 *h, u32 *pitch, u32 *bpp)
{
    EFI_GOP *gop = 0;
    if (g_bs->LocateProtocol(&g_gop_guid, 0, (void **)&gop) != 0 || !gop || !gop->ModeInfo)
        return -1;
    GOP_MODE *mi = gop->ModeInfo;
    u32 want[3][2] = {{1280, 1024}, {1024, 768}, {800, 600}};
    for (int k = 0; k < 3; k++)
        for (u32 i = 0; i < mi->MaxMode; i++)
        {
            u64 sz = 0;
            GOP_MODE_INFO *c = 0;
            if (gop->QueryMode(gop, i, &sz, &c) != 0 || !c)
                continue;
            if (c->HorizontalResolution == want[k][0] && c->VerticalResolution == want[k][1])
            {
                if (gop->SetMode(gop, i) == 0)
                {
                    mi = gop->ModeInfo;
                    *fb = mi->FrameBufferBase;
                    *w = mi->HorizontalResolution;
                    *h = mi->VerticalResolution;
                    *pitch = mi->HorizontalResolution * 4;
                    *bpp = 32;
                    return 0;
                }
            }
        }
    *fb = mi->FrameBufferBase;
    *w = mi->HorizontalResolution;
    *h = mi->VerticalResolution;
    *pitch = mi->HorizontalResolution * 4;
    *bpp = 32;
    return *fb ? 0 : -1;
}

static int pci_display('''

s = s.replace('static int pci_display(', helper, 1)

old = '    int have_fb = pci_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;'
new = ('    int have_fb = pci_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;\n'
       '    if (!have_fb)\n'
       '    {\n'
       '        have_fb = gop_fb(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;\n'
       '        dbg_out(have_fb ? "INFINITY stage: GOP framebuffer " : "INFINITY stage: no framebuffer ");\n'
       '    }')
assert old in s
s = s.replace(old, new, 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('patched efi.c')
