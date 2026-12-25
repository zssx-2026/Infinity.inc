#include "kernel.h"
#include "sys.h"
#include "bootinfo.h"

// ---------------- tick source ----------------
static volatile u64 g_ticks;
static u64 g_tsc_hz;

static bool g_irq_clock = true;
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
        u64 lim = t0 + 50000000ull; // ~15 ms of TSC, bounded
        while (rdtsc() < lim)
        {
            u16 n = pit_counter();
            u32 d = c0 >= n ? (u32)(c0 - n) : (u32)(c0 + 1193 - n);
            c = n;
            if (d >= 300)
                break;
        }
        u64 t1 = rdtsc();
        u32 delta = c0 >= c ? (u32)(c0 - c) : (u32)(c0 + 1193 - c);
        if (delta < 100)
            continue;
        g_tsc_hz = (t1 - t0) * 1193182u / delta;
        g_tsc_per_ms = g_tsc_hz / 1000;
        if (!g_tsc_per_ms)
            g_tsc_per_ms = 1;
        g_tsc_base = rdtsc();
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
    if (boot_info()->payload_mem)
    {
        // the UEFI loader hands the payload over in memory: firmware leaves the
        // legacy IRQs dead, so run the whole machine on a polled clock
        g_irq_clock = false;
        calibrate_tsc_polled();
        klog("[timer] uefi polled clock, tsc ~%lu MHz\n", g_tsc_hz / 1000000);
        return;
    }
    klog("[dbg] t0\n");
    u64 t0 = rdtsc();
    cpu_sti();
    klog("[dbg] t1\n");
    // bounded wait: firmware may keep the legacy timer IRQ masked
    while (g_ticks < 20 && rdtsc() - t0 < 3000000000ull)
        __asm__ __volatile__("pause");
    klog("[dbg] t2 ticks=%lu\n", g_ticks);
    if (g_ticks < 20)
    {
        g_irq_clock = false;
        calibrate_tsc_polled();
        klog("[timer] no irq clock, tsc ~%lu MHz\n", g_tsc_hz / 1000000);
        return;
    }
    u64 dt = rdtsc() - t0;
    g_tsc_hz = dt * 50;
    g_tsc_base = t0;
    if (!g_tsc_per_ms)
        g_tsc_per_ms = g_tsc_hz / 1000;
    klog("[timer] pit 1000 Hz, tsc ~%lu MHz\n", g_tsc_hz / 1000000);
}

u64 timer_ticks(void)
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
}

// ---------------- event queue ----------------
static Event g_evq[EVENT_QUEUE];
static volatile int g_ev_head, g_ev_tail;

void ev_push(int type, i32 a, i32 b, i32 c)
{
    int next = (g_ev_head + 1) % EVENT_QUEUE;
    if (next == g_ev_tail)
        return;
    g_evq[g_ev_head].type = type;
    g_evq[g_ev_head].a = a;
    g_evq[g_ev_head].b = b;
    g_evq[g_ev_head].c = c;
    g_ev_head = next;
}

bool ev_pop(Event *e)
{
    if (g_ev_tail == g_ev_head)
        return false;
    *e = g_evq[g_ev_tail];
    g_ev_tail = (g_ev_tail + 1) % EVENT_QUEUE;
    return true;
}

// ---------------- keyboard ----------------
static const char g_map[128] = {
    0, KEY_ESC, '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', KEY_BACKSPACE, KEY_TAB,
    'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']', KEY_ENTER, 0, 'a', 's',
    'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', '\'', '`', 0, '\\', 'z', 'x', 'c', 'v',
    'b', 'n', 'm', ',', '.', '/', 0, '*', 0, ' ', 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, '7', '8', '9', '-', '4', '5', '6', '+', '1',
    '2', '3', '0', '.', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
};

static const char g_map_shift[128] = {
    0, KEY_ESC, '!', '@', '#', '$', '%', '^', '&', '*', '(', ')', '_', '+', KEY_BACKSPACE, KEY_TAB,
    'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '{', '}', KEY_ENTER, 0, 'A', 'S',
    'D', 'F', 'G', 'H', 'J', 'K', 'L', ':', '"', '~', 0, '|', 'Z', 'X', 'C', 'V',
    'B', 'N', 'M', '<', '>', '?', 0, '*', 0, ' ', 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, '7', '8', '9', '-', '4', '5', '6', '+', '1',
    '2', '3', '0', '.', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
};

static int g_mods;
static bool g_e0;
static u8 g_ext_map[8] = {0};

static void kbd_handle(u8 sc)
{
    if (sc == 0xE0)
    {
        g_e0 = true;
        return;
    }
    bool release = (sc & 0x80) != 0;
    u8 code = sc & 0x7F;
    int key = 0;

    if (g_e0)
    {
        g_e0 = false;
        switch (code)
        {
        case 0x48: key = KEY_UP; break;
        case 0x50: key = KEY_DOWN; break;
        case 0x4B: key = KEY_LEFT; break;
        case 0x4D: key = KEY_RIGHT; break;
        case 0x53: key = KEY_DELETE; break;
        case 0x47: key = KEY_HOME; break;
        case 0x4F: key = KEY_END; break;
        case 0x1D: key = -MOD_CTRL; break;
        case 0x38: key = -MOD_ALT; break;
        default: return;
        }
    }
    else
    {
        if (code == 0x58)
        {
            ev_push(EV_KEY, KEY_F12, release ? 0 : 1, 0);
            return;
        }
        if (code == 0x2A || code == 0x36)
        {
            if (release)
                g_mods &= ~MOD_SHIFT;
            else
                g_mods |= MOD_SHIFT;
            return;
        }
        if (code == 0x1D)
        {
            if (release)
                g_mods &= ~MOD_CTRL;
            else
                g_mods |= MOD_CTRL;
            return;
        }
        if (code == 0x38)
        {
            if (release)
                g_mods &= ~MOD_ALT;
            else
                g_mods |= MOD_ALT;
            return;
        }
        key = (g_mods & MOD_SHIFT) ? g_map_shift[code] : g_map[code];
        if ((g_mods & MOD_CTRL) && key >= 'a' && key <= 'z')
            key = key - 'a' + 1;
    }

    if (key < 0)
    {
        int bit = -key;
        if (release)
            g_mods &= ~bit;
        else
            g_mods |= bit;
        return;
    }
    if (!key)
        return;
    ev_push(EV_KEY, key, release ? 0 : 1, 0);
    (void)g_ext_map;
}

// ---------------- PS/2 mouse ----------------
static u8 g_mouse_cycle;
static u8 g_mouse_pkt[3];

static void mouse_wait_write(void)
{
    for (int i = 0; i < 100000; i++)
        if (!(inb(0x64) & 2))
            return;
}

static void mouse_wait_read(void)
{
    for (int i = 0; i < 100000; i++)
        if (inb(0x64) & 1)
            return;
}

static void mouse_cmd(u8 cmd)
{
    mouse_wait_write();
    outb(0x64, 0x64);
    mouse_wait_write();
    outb(0x60, cmd);
    mouse_wait_read();
    inb(0x60);
}

static void mouse_handle(u8 b)
{
    switch (g_mouse_cycle)
    {
    case 0:
        if (!(b & 0x08))
            return;
        g_mouse_pkt[0] = b;
        g_mouse_cycle = 1;
        break;
    case 1:
        g_mouse_pkt[1] = b;
        g_mouse_cycle = 2;
        break;
    case 2:
        g_mouse_pkt[2] = b;
        g_mouse_cycle = 0;
        break;
    }
    if (g_mouse_cycle != 0)
        return;

    u8 flags = g_mouse_pkt[0];
    if (flags & 0xC0)
        return;
    i32 dx = g_mouse_pkt[1];
    i32 dy = g_mouse_pkt[2];
    if (flags & 0x10)
        dx -= 256;
    if (flags & 0x20)
        dy -= 256;
    if (dx || dy)
        ev_push(EV_MOUSE_MOVE, dx, -dy, 0);

    static u8 prev;
    u8 btn = flags & 0x07;
    for (int i = 0; i < 2; i++)
    {
        bool was = (prev >> i) & 1, now = (btn >> i) & 1;
        if (was && !now)
            ev_push(EV_MOUSE_UP, i, 0, 0);
        if (!was && now)
            ev_push(EV_MOUSE_DOWN, i, 0, 0);
    }
    if ((prev & 0x04) != (btn & 0x04))
    {
        // middle button unused
    }
    prev = btn;
}

// ---- ps2 byte queues ----------------------------------------------------
#define PS2_RING 256
static volatile u8 g_ps2[PS2_RING];
static volatile u32 g_ps2_head, g_ps2_tail;
static volatile u8 g_mouse_raw[PS2_RING];
static volatile u32 g_mouse_head, g_mouse_tail;

static void ps2_push(u8 b)
{
    u32 nt = (g_ps2_tail + 1) % PS2_RING;
    if (nt == g_ps2_head)
        return;
    g_ps2[g_ps2_tail] = b;
    g_ps2_tail = nt;
}

static bool ps2_pop(u8 *b)
{
    if (g_ps2_head == g_ps2_tail)
        return false;
    *b = g_ps2[g_ps2_head];
    g_ps2_head = (g_ps2_head + 1) % PS2_RING;
    return true;
}

static void report_push(u8 b)
{
    u32 nt = (g_mouse_tail + 1) % PS2_RING;
    if (nt == g_mouse_head)
        return;
    g_mouse_raw[g_mouse_tail] = b;
    g_mouse_tail = nt;
}

static bool report_pop(u8 *b)
{
    if (g_mouse_head == g_mouse_tail)
        return false;
    *b = g_mouse_raw[g_mouse_head];
    g_mouse_head = (g_mouse_head + 1) % PS2_RING;
    return true;
}

void irq_dispatch(u8 irq)
{
    if (irq == 0)
    {
        g_ticks++;
    }
    else if (irq == 1)
    {
        // Queue the raw byte and stop here: parsing in the interrupt handler
        // costs time during which the one-byte controller buffer can be
        // overwritten, which is how keystrokes were being lost.
        u8 st = inb(0x64);
        while (st & 1)
        {
            u8 data = inb(0x60);
            if ((st & 0x20) == 0)
                ps2_push(data);
            else
                report_push(data);
            st = inb(0x64);
        }
    }
    else if (irq == 12)
    {
        u8 st = inb(0x64);
        if ((st & 0x21) == 0x21)
            mouse_handle(inb(0x60));
    }
}

// Bytes are collected with IRQ1 masked so the hardware and the handler can
// never consume each other's scancode, then parsed at frame time.
void input_poll(void)
{
    u8 was = 0;
    __asm__ volatile("inb $0x21, %0" : "=a"(was));
    outb(0x21, (u8)(was | 0x02));
    for (int guard = 0; guard < 64; guard++)
    {
        u8 st = inb(0x64);
        if (!(st & 1))
            break;
        u8 data = inb(0x60);
        if ((st & 0x20) == 0)
            ps2_push(data);
        else
            report_push(data);
    }
    outb(0x21, was);

    for (int guard = 0; guard < 128; guard++)
    {
        u8 data;
        if (ps2_pop(&data))
            kbd_handle(data);
        else if (report_pop(&data))
            mouse_handle(data);
        else
            break;
    }
}

void input_init(void)
{
    g_mods = 0;
    g_e0 = false;
    g_mouse_cycle = 0;

    // flush the controller
    while (inb(0x64) & 1)
        inb(0x60);

    // enable the auxiliary device
    mouse_wait_write();
    outb(0x64, 0xA8);
    mouse_cmd(0xF6); // defaults
    mouse_cmd(0xF3); // set sample rate
    mouse_wait_write();
    outb(0x60, 40);
    mouse_wait_read();
    inb(0x60);
    mouse_cmd(0xE8); // resolution
    mouse_cmd(0xF3);
    mouse_wait_write();
    outb(0x60, 3);
    mouse_wait_read();
    inb(0x60);
    mouse_cmd(0xF4); // enable reporting

    irq_unmask(0);
    irq_unmask(1);
    irq_unmask(2);
    irq_unmask(12);
    klog("[input] ps/2 keyboard + mouse ready\n");
}

int input_mods(void) { return g_mods; }

void rtc_read(int *y, int *mo, int *d, int *h, int *mi, int *s, int *wday)
{
    outb(0x70, 0x0A);
    for (int i = 0; i < 1000000 && (inb(0x71) & 0x80); i++)
        ;
    outb(0x70, 0x0B);
    u8 regb = inb(0x71);
    bool bcd = !(regb & 0x04);
    bool h12 = !(regb & 0x02);
    u8 vals[7];
    const u8 regs[7] = {0x00, 0x02, 0x04, 0x07, 0x08, 0x09, 0x06};
    for (int i = 0; i < 7; i++)
    {
        outb(0x70, regs[i]);
        vals[i] = inb(0x71);
    }
    int out[7];
    for (int i = 0; i < 7; i++)
    {
        u8 v = vals[i];
        if (bcd)
            v = (u8)((v & 0x0F) + ((v >> 4) * 10));
        out[i] = v;
    }
    // register order read above is seconds, minutes, hours, day, month, year
    if (h12 && (vals[2] & 0x80))
        out[2] = (out[2] & 0x7F) + 12;
    int year = out[5] < 70 ? 2000 + out[5] : 1900 + out[5];
    if (y) *y = year;
    if (mo) *mo = out[4];
    if (d) *d = out[3];
    if (h) *h = out[2];
    if (mi) *mi = out[1];
    if (s) *s = out[0];
    if (wday) *wday = out[6];
}

void rtc_write_cmos(u8 reg, u8 val)
{
    outb(0x70, reg);
    outb(0x71, val);
}

u8 rtc_read_cmos(u8 reg)
{
    outb(0x70, reg);
    return inb(0x71);
}
