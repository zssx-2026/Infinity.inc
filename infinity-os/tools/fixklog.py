import io
import sys

NL = chr(10)
BS = chr(92)

p = sys.argv[1] if len(sys.argv) > 1 else 'src/ahci.c'
lines = io.open(p, encoding='utf-8').read().split(NL)
out = []
i = 0
while i < len(lines):
    l = lines[i]
    st = l.strip()
    if st.startswith('klog("') and not st.endswith(');'):
        j = i + 1
        tail = lines[j].strip() if j < len(lines) else ''
        head = l.rstrip()
        if tail.startswith('");'):
            out.append(head + BS + 'n");')
            i = j + 1
            continue
        if tail.startswith('", ') and tail.endswith(');'):
            out.append(head + BS + 'n", ' + tail[2:] if tail.startswith('", ') else head)
            out[-1] = head + BS + 'n", ' + tail[2:]
            i = j + 1
            continue
    out.append(l)
    i += 1
io.open(p, 'w', encoding='utf-8', newline=NL).write(NL.join(out))
print('repaired')
