import io

p = 'src/nvme.c'
s = io.open(p, encoding='utf-8').read()
anchor = '    if (!found || !bar0)'
dump = '''    for (u32 bb = 0; bb < 2; bb++)
        for (u32 dd = 0; dd < 32; dd++)
        {
            u32 id = pci_read((u8)bb, (u8)dd, 0, 0);
            u32 cl = pci_read((u8)bb, (u8)dd, 0, 8);
            if ((id & 0xFFFF) != 0xFFFF && (id & 0xFFFF) != 0 && (cl >> 16) == 0x0108)
                klog("[nvme] HIT b%d d%d id=%x cl=%x ", bb, dd, id, cl >> 16);
        }

'''
assert anchor in s
s = s.replace(anchor, dump + anchor, 1)
s = s.replace('    for (u32 bb = 1; bb < 4; bb++)\n', '', 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('storage-class dump')
