import io

s = io.open('src/timer.c', encoding='utf-8').read()
i = s.find('void timer_init(void)')
j = s.find('\n}', i)
print(repr(s[i:j + 2]))
