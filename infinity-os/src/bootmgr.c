#include "bootmgr.h"
#include "kernel.h"
#include "bootinfo.h"
#include "version.h"
#include "sys.h"
#include "gfx.h"
#include "font.h"
#include "theme.h"

extern Surface *g_back;
extern i32 g_key_pending;

#define ITEMS 5

static void reboot_now(void)
{
    klog("[bootmgr] reboot\n");
    for (int i = 0; i < 20; i++)
        outb(0x80, 0);
    outb(0xCF9, 0x06); // full reset through the chipset reset control
    for (;;)
        cpu_hlt();
}

static void power_off(void)
{
    klog("[bootmgr] power off\n");
    // ACPI: walk the RSDP the loader handed over to the FADT and use S5.
    u64 rsdp = boot_info() ? boot_info()->acpi_rsdp : 0;
    if (rsdp)
    {
        u8 *p = (u8 *)(usize)rsdp;
        u32 len = *(u32 *)(p + 20);
        u64 rsdt = (len >= 36 && *(u64 *)(p + 24)) ? *(u64 *)(p + 24) : *(u32 *)(p + 16);
        if (rsdt)
        {
            u8 *t = (u8 *)(usize)rsdt;
            u32 tlen = *(u32 *)(t + 4);
            for (u32 off = 36; off + 4 <= tlen && off < 4096; off += len >= 36 ? 8 : 4)
            {
                u64 ent = len >= 36 ? *(u64 *)(t + off) : *(u32 *)(t + off);
                u8 *sdt = (u8 *)(usize)ent;
                if (!sdt || sdt[0] != 'F' || sdt[1] != 'A' || sdt[2] != 'D' || sdt[3] != 'T')
                    continue;
                u32 pm1a = *(u32 *)(sdt + 64);
                u16 slp_typa = *(u16 *)(sdt + 70 + 0);
                u16 slp_typb = *(u16 *)(sdt + 70 + 2);
                if (!pm1a)
                    break;
                outw((u16)pm1a, (u16)((slp_typa << 10) | (1 << 13)));
                if (*(u32 *)(sdt + 68))
                    outw((u16)(*(u32 *)(sdt + 68) & 0xFFFF),
                         (u16)((slp_typb << 10) | (1 << 13)));
                for (int i = 0; i < 200; i++)
                    sleep_ms(10);
                break;
            }
        }
    }
    for (;;)
        cpu_hlt();
}

static void draw(Surface *s, i32 sel, int countdown, bool menu_open)
{
    Font *f19 = font_get(19);
    Font *f15 = font_get(15);
    Font *f13 = font_get(13);

    for (i32 y = 0; y < s->h; y++)
        gfx_fill(s, (Rect){0, y, s->w, 1}, gfx_lerp(P.bg, P.bg2, (double)y / (double)s->h));

    i32 pw = MIN(560, s->w - 80), ph = 340;
    Rect panel = {(s->w - pw) / 2, (s->h - ph) / 2, pw, ph};
    gfx_round(s, panel, 18, (P.layer & 0xFFFFFF) | 0xD8000000u);

    Rect logo = {panel.x + 28, panel.y + 26, 44, 44};
    gfx_round(s, logo, 12, P.accent);
    text_center(s, f19, logo, RGB(255, 255, 255), "∞");

    text(s, f19, logo.x + 60, panel.y + 26, P.text, "Infinity Boot Manager");
    text(s, f13, logo.x + 60, panel.y + 52, P.text3, "Infinity OS " INFINITY_VERSION_FULL "  ·  A:");

    const char *label[ITEMS] = {"正常启动", "安全模式", "系统自检", "重新启动", "关闭计算机"};
    const char *note[ITEMS] = {"Infinity OS " INFINITY_VERSION_FULL, "默认主题，跳过动画", "检查磁盘、组件与注册表",
                               "重启这台计算机", "安全关闭电源"};
    i32 y = panel.y + 96;
    for (int i = 0; i < ITEMS; i++)
    {
        Rect row = {panel.x + 24, y, panel.w - 48, 50};
        if (i == sel)
        {
            gfx_round(s, row, 12, (P.accent & 0xFFFFFF) | 0x3C000000u);
            gfx_round(s, (Rect){row.x, row.y + 12, 3, row.h - 24}, 2, P.accent);
        }
        text(s, f15, row.x + 18, row.y + 8, i == sel ? P.text : P.text2, label[i]);
        text(s, f13, row.x + 18, row.y + 28, P.text3, note[i]);
        if (i == sel)
            text_right(s, f13, (Rect){row.x, row.y + 16, row.w - 18, 20}, P.accent,
                       menu_open ? "已选择" : "默认");
        y += 54;
    }

    if (menu_open)
        text_center(s, f13, (Rect){panel.x, panel.y + panel.h - 30, panel.w, 20}, P.text3,
                    "↑ ↓ 选择   ·   回车确认");
    else
    {
        char buf[64];
        snprintf(buf, sizeof buf, "%d 秒后自动启动   ·   按任意键进入菜单", countdown);
        text_center(s, f13, (Rect){panel.x, panel.y + panel.h - 30, panel.w, 20}, P.text3, buf);
    }
}

int bootmgr_run(void)
{
    Surface *s = g_back;
    if (!s)
        return 0;
    i32 sel = 0;
    bool menu_open = false;
    int countdown = 3;
    u64 started = millis();
    u64 deadline = millis() + 1000;

    for (;;)
    {
        draw(s, sel, countdown, menu_open);
        fb_present(s, (Rect){0, 0, s->w, s->h});

        input_poll();
        i32 k = 0;
        Event ev;
        while (ev_pop(&ev))
        {
            if (ev.type == EV_KEY && ev.b)
                k = ev.a;
            else if (ev.type == EV_MOUSE_DOWN)
                k = k ? k : -1;
        }
        if (k)
        {
            if (k < 0)
                k = 0;
            if (!menu_open)
            {
                menu_open = true;
                if (k == KEY_DOWN)
                    sel = 1;
            }
            else if (k == KEY_UP)
                sel = (sel + ITEMS - 1) % ITEMS;
            else if (k == KEY_DOWN)
                sel = (sel + 1) % ITEMS;
            else if (k == KEY_ENTER || k == KEY_ESC)
            {
                if (k == KEY_ESC)
                    sel = 0;
                break;
            }
        }

        if (!menu_open && millis() >= deadline)
        {
            if (--countdown <= 0)
                break;
            deadline = millis() + 1000;
        }
        sleep_ms(16);
    }

    if (sel == 2)
        return 2;
    if (sel == 3)
        reboot_now();
    if (sel == 4)
        power_off();
    klog("[bootmgr] mode=%d elapsed=%u\n", sel, (u32)(millis() - started));
    return sel == 1 ? 1 : 0;
}
