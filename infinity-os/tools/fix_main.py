import io
import re

p = 'src/main.c'
s = io.open(p, encoding='utf-8').read()
NL = chr(10)
BS = chr(92)
rep = ('    klog("[dbg] setup %d' + BS + 'n", (int)installed);' + NL +
       '    klog("[ui] palette bg=%x layer=%x accent=%x' + BS + 'n", P.bg, P.layer, P.accent);' + NL +
       '    wm_init(g_back);' + NL +
       '    klog("[dbg] splash' + BS + 'n");')
s = re.sub(r'    klog\("\[dbg\] setup %d', lambda m: rep, s, count=1)
# drop everything left between the new rep and wm_init duplication
s = s.replace('    klog("[dbg] splash' + NL + '");', '    klog("[dbg] splash' + BS + 'n");')
s = s.replace('    klog("[dbg] loop' + NL + '");', '    klog("[dbg] loop' + BS + 'n");')
io.open(p, 'w', encoding='utf-8', newline=NL).write(s)
print('ok')
