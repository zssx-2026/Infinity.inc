import io

NL = chr(10)
BS = chr(92)

p = 'src/timer.c'
s = io.open(p, encoding='utf-8').read()

old_init = '''void timer_init(void)
{
    u32 div = 1193182 / 1000;
    outb(0x43, 0x36);
    outb(0x40, (u8)(div & 0xFF));
    outb(0x40, (u8)(div >> 8));
    g_ticks = 0;
    // rough calibration of the TSC against the PIT for uptime reporting
    u64 t0 = rdtsc();
    u64 k0 = g_ticks;
    cpu_sti();
    while (g_ticks < k0 + 20)
        cpu_hlt();
    u64 dt = rdtsc() - t0;
    g_tsc_hz = dt * 50;
    klog("[timer] pit 1000 Hz, tsc ~%lu MHz" NEWLINE_ARG "g_tsc_hz / 1000000);
}
'''

new_init = '''static bool g_irq_clock = true;
static u64 g_tsc_base;
static u64 g_tsc_per_ms = 1;

static u16 pit_counter(void)
{
    outb(0x43, 0x00);
    u8 lo = inb(0x40);
    u8 hi = inb(0x40);
    return (u16)(lo | ((u16)hi << 8));
}

// The PIT keeps counting even when firmware leaves the legacy IRQs masked (a
// UEFI boot usually does), so poll its counter to calibrate the TSC instead.
static void calibrate_tsc_polled(void)
{
    for (int attempt = 0; attempt < 4; attempt++)
    {
        u16 c0 = pit_counter();
        u64 t0 = rdtsc();
        u16 c = c0;
        for (u32 spin = 0; spin < 40000000; spin++)
        {
            u16 n = pit_counter();
            if (n > c0)
            {
                c = n;
                break;
            }
            u32 d = (u32)(c0 - n);
            if (d >= 300)
            {
                c = n;
                break;
            }
            c = n;
        }
        u64 t1 = rdtsc();
        u32 delta = c0 >= c ? (u32)(c0 - c) : (u32)(c0 + 1193 - c);
        if (delta < 100)
            continue;
        g_tsc_hz = (t1 - t0) * 1193182u / delta;
        g_tsc_per_ms = g_tsc_hz / 1000;
        if (!g_tsc_per_ms)
            g_tsc_per_ms = 1;
        g_tsc_base = t1;
        return;
    }
    g_tsc_hz = 2000000000ull;
    g_tsc_per_ms = 2000000ull;
    g_tsc_base = rdtsc();
}

void timer_init(void)
{
    u32 div = 1193182 / 1000;
    outb(0x43, 0x36);
    outb(0x40, (u8)(div & 0xFF));
    outb(0x40, (u8)(div >> 8));
    g_ticks = 0;
    u64 t0 = rdtsc();
    cpu_sti();
    // bounded wait: firmware may keep the legacy timer IRQ masked
    while (g_ticks < 20 && rdtsc() - t0 < 3000000000ull)
        __asm__ __volatile__("pause");
    if (g_ticks < 20)
    {
        g_irq_clock = false;
        calibrate_tsc_polled();
        klog("[timer] irq clock unavailable, tsc ~%lu MHz" NEWLINE_ARG "g_tsc_hz / 1000000);
        return;
    }
    u64 dt = rdtsc() - t0;
    g_tsc_hz = dt * 50;
    if (!g_tsc_per_ms)
        g_tsc_per_ms = g_tsc_hz / 1000;
    g_tsc_base = t0;
    klog("[timer] pit 1000 Hz, tsc ~%lu MHz" NEWLINE_ARG "g_tsc_hz / 1000000);
}
'''

new_init = new_init.replace('NEWLINE_ARG', BS + 'n", ')
old_init = old_init.replace('NEWLINE_ARG', BS + 'n", ')

assert old_init in s, 'timer_init block not found'
s = s.replace(old_init, new_init)

s = s.replace('''u64 timer_ticks(void) { return g_ticks; }
u64 millis(void) { return g_ticks; }

void sleep_ms(u64 ms)
{
    u64 until = g_ticks + ms;
    while (g_ticks < until)
        cpu_hlt();
}''', '''u64 timer_ticks(void)
{
    if (g_irq_clock)
        return g_ticks;
    return (rdtsc() - g_tsc_base) / g_tsc_per_ms;
}

u64 millis(void) { return timer_ticks(); }

void sleep_ms(u64 ms)
{
    u64 until = timer_ticks() + ms;
    while (timer_ticks() < until)
        __asm__ __volatile__("pause");
}''')

# polling hooks: drain the i8042 when firmware leaves IRQs masked
s = s.replace('void input_init(void)', '''void input_poll(void)
{
    for (int guard = 0; guard < 64; guard++)
    {
        u8 st = inb(0x64);
        if (!(st & 1))
            return;
        u8 data = inb(0x60);
        if (st & 0x20)
            mouse_handle(data);
        else
            kbd_handle(data);
    }
}

void input_init(void)''')

io.open(p, 'w', encoding='utf-8', newline=NL).write(s)
print('timer patched')
