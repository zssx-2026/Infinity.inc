import io

p = 'boot/efi.c'
s = io.open(p, encoding='utf-8').read()

s = s.replace('static int pci_display(u64 *fb, u32 *w, u32 *h, u32 *pitch, u32 *bpp)\n{',
              'static int pci_display(u64 *fb, u32 *w, u32 *h, u32 *pitch, u32 *bpp)\n{\n    ser_out("pd enter\\r\\n");', 1)

old = '                u32 cls = pci_read32((u8)bus, (u8)dev, (u8)fn, 8) >> 24;'
new = ('                if ((id & 0xFFFF) == 0xFFFF)\n'
       '                    continue;\n'
       '                ser_hex("pdev", (long)id);\n'
       '                u32 cls = pci_read32((u8)bus, (u8)dev, (u8)fn, 8) >> 24;')
assert old in s
s = s.replace(old, new, 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('breadcrumbs added')
