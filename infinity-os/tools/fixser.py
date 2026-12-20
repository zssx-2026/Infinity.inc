import io

p = 'boot/efi.c'
lines = io.open(p, encoding='utf-8').read().split('\n')
out = []
i = 0
while i < len(lines):
    l = lines[i]
    if l.strip() == 'ser_out(s);':
        out.append(l)
        out.append('    ser_out("' + chr(92) + 'r' + chr(92) + 'n");')
        j = i + 1
        while j < len(lines) and lines[j].strip() in ('', '");', '"', "')"):
            j += 1
        i = j
        continue
    out.append(l)
    i += 1
io.open(p, 'w', encoding='utf-8', newline='\n').write('\n'.join(out))
print('ok')
