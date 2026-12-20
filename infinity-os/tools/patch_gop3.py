import io

p = 'boot/efi.c'
s = io.open(p, encoding='utf-8').read()

old = '''    int have_fb = pci_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
    if (!have_fb)
    {
        have_fb = gop_fb(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
        dbg_out(have_fb ? "INFINITY stage: GOP framebuffer " : "INFINITY stage: no framebuffer ");
    }'''
new = '''    // GOP first: it is the only source that is correct on every firmware and
    // every emulated adapter (virtio-vga has no bochs/VMware register block)
    int have_fb = gop_fb(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
    dbg_out(have_fb ? "INFINITY stage: GOP framebuffer " : "INFINITY stage: probing display ");
    if (!have_fb)
    {
        have_fb = pci_display(&fbv, &fw, &fh, &fpitch, &fbpp) == 0;
        dbg_out(have_fb ? "INFINITY stage: PCI framebuffer " : "INFINITY stage: no framebuffer ");
    }'''
assert old in s
s = s.replace(old, new, 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('GOP first')
