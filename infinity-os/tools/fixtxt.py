import io

p = 'src/ui.c'
lines = io.open(p, encoding='utf-8').read().split('\n')
i = [n for n, l in enumerate(lines) if '[txt] id=' in l][0]
lines[i] = ('            klog("[txt] id=%d len=%d caret=%d' + chr(92) + 'n", id, (int)strlen(buf), g_caret);')
j = i + 1
while j < len(lines) and lines[j].strip() in ('")', "')", '"', "'"):
    del lines[j]
io.open(p, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines))
print(lines[i])
