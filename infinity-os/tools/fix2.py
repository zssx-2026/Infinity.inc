import io

NL = chr(10)
BS = chr(92)

p = 'src/timer.c'
lines = io.open(p, encoding='utf-8').read().split(NL)
out = []
i = 0
while i < len(lines):
    l = lines[i]
    st = l.strip()
    if st.startswith('klog("[dbg]') and not st.endswith(');'):
        j = i + 1
        tail = lines[j].strip() if j < len(lines) else ''
        head = l.rstrip()
        if tail.startswith('");'):
            out.append(head + BS + 'n");')
            i = j + 1
            continue
        if tail.startswith('", ') and tail.endswith(');'):
            out.append(head + BS + 'n' + tail[1:])
            i = j + 1
            continue
    out.append(l)
    i += 1
io.open(p, 'w', encoding='utf-8', newline=NL).write(NL.join(out))
print('fixed')
