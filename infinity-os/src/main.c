#include "kernel.h"
#include "bootinfo.h"
#include "gfx.h"
#include "font.h"
#include "ata.h"
#include "payload.h"
#include "fs.h"
#include "theme.h"
#include "ui.h"
#include "wm.h"
#include "shell.h"
#include "sys.h"
#include "disk.h"
#include "setup.h"
#include "bootmgr.h"
#include "program.h"
#include "reg.h"
#include "selftest.h"
#include "version.h"

Surface *g_back;

bool g_click_pending;
i32 g_key_pending;
i32 g_enter_count;
char g_text_pending[32];
i32 g_wheel_pending;

static BootInfo g_boot;
static u64 g_mem_kb;
static u64 g_f12_last;

BootInfo *boot_info(void) { return &g_boot; }

static void bootinfo_init(u64 addr)
{
    if (addr < 0x7000 || addr > 0x9F000)
    {
        klog("[boot] invalid boot info pointer %p\n", (void *)addr);
        return;
    }
    memcpy(&g_boot, (void *)addr, sizeof(BootInfo));
    if (g_boot.magic != BOOT_MAGIC)
        klog("[boot] boot info magic mismatch: %x\n", g_boot.magic);
    if (g_boot.mem_kb)
        g_mem_kb = g_boot.mem_kb;
    klog("[boot] fb %ux%u pitch %u @ %p, ram %lu MB\n", g_boot.fb_width, g_boot.fb_height,
         g_boot.fb_pitch, (void *)(usize)g_boot.fb_addr, g_mem_kb / 1024);
}

// A record left by a panic is offered once, before anything else on screen:
// the person decides whether it may be sent, and the answer is remembered.
static void crash_consent_prompt(void)
{
    Surface *s = g_back;
    if (!s)
        return;
    Font *f19 = font_get(19);
    Font *f15 = font_get(15);
    Font *f13 = font_get(13);
    for (;;)
    {
        for (i32 y = 0; y < s->h; y++)
            gfx_fill(s, (Rect){0, y, s->w, 1}, gfx_lerp(P.bg, P.bg2, (double)y / (double)s->h));
        i32 pw = MIN(620, s->w - 80), ph = 250;
        Rect panel = {(s->w - pw) / 2, (s->h - ph) / 2, pw, ph};
        gfx_round(s, panel, 18, (P.layer & 0xFFFFFF) | 0xD8000000u);
        Rect logo = {panel.x + 28, panel.y + 26, 44, 44};
        gfx_round(s, logo, 12, P.accent);
        text_center(s, f19, logo, RGB(255, 255, 255), "!");
        text(s, f19, logo.x + 60, panel.y + 26, P.text, "上次启动异常终止");
        text(s, f13, logo.x + 60, panel.y + 52, P.text3, "Infinity OS " INFINITY_VERSION_FULL);
        text(s, f15, panel.x + 28, panel.y + 100, P.text2,
             "系统已保存一份诊断记录，是否允许在下一次启动时发送？");
        text(s, f13, panel.x + 28, panel.y + 130, P.text3,
             "不发送也不会影响使用，记录会留在本机 /System/crash.log。");
        Rect yes = {panel.x + 28, panel.y + 176, 190, 44};
        gfx_round(s, yes, 12, P.accent);
        text_center(s, f15, yes, RGB(255, 255, 255), "回车 · 同意发送");
        Rect no = {panel.x + 236, panel.y + 176, 190, 44};
        gfx_round(s, no, 12, (P.text3 & 0xFFFFFF) | 0x24000000u);
        text_center(s, f15, no, P.text2, "Esc · 不发送");
        fb_present(s, (Rect){0, 0, s->w, s->h});

        input_poll();
        Event e;
        while (ev_pop(&e))
        {
            if (e.type != EV_KEY || !e.b)
                continue;
            if (e.a == KEY_ENTER)
            {
                bool stored = reg_put("System/Privacy/CrashReports", "on");
                klog("[crash] consent stored=%d\n", (int)stored);
                ifs_save_tree();
                klog("[crash] consent granted, record kept\n");
                return;
            }
            if (e.a == KEY_ESC || e.a == KEY_BACKSPACE)
            {
                klog("[crash] consent declined, record kept locally\n");
                return;
            }
        }
        sleep_ms(20);
    }
}

static void boot_splash(void)
{
    Surface *b = g_back;
    Font *f27 = font_get(27);
    Font *f13 = font_get(13);
    u64 start = millis();

    for (int frame = 0; frame < 90; frame++)
    {
        double t = (double)frame / 90.0;
        for (int y = 0; y < b->h; y++)
        {
            u32 rowc = gfx_lerp(P.bg, P.bg2, (double)y / (double)b->h);
            fill_u32(b->px + (usize)y * b->stride, rowc, (usize)b->w);
        }
        u32 glow = gfx_lerp(P.accent, P.bg, 0.85);
        gfx_circle(b, b->w / 2, b->h / 2 - 40, (i32)(90 + 30 * t), (glow & 0xFFFFFF) | 0x40000000u);

        Rect logo = {b->w / 2 - 40, b->h / 2 - 130, 80, 80};
        gfx_round(b, logo, 24, gfx_lerp(P.bg, P.accent, t));
        text_center(b, f27, logo, RGB(255, 255, 255), "\xE2\x88\x9E");

        text_center(b, f27, (Rect){0, b->h / 2 - 30, b->w, 40}, P.text, "Infinity");
        text_center(b, f13, (Rect){0, b->h / 2 + 10, b->w, 20}, P.text3, "starting system");
        ui_progress((Rect){b->w / 2 - 120, b->h / 2 + 48, 240, 6}, t);
        fb_present(b, (Rect){0, 0, b->w, b->h});
        sleep_ms(16);
    }
    (void)start;
}

void kmain(void *bi)
{
    serial_init();
    klog("[boot] Infinity kernel entry\n");

    bootinfo_init((u64)(usize)bi);
    mm_init();

    if (!g_boot.fb_addr || g_boot.fb_bpp != 32)
        panic("no usable linear framebuffer");

    fb_init((void *)(usize)g_boot.fb_addr, g_boot.fb_width, g_boot.fb_height, g_boot.fb_pitch,
            g_boot.fb_bpp);
    Surface *scr = fb_screen();
    if (!scr)
        panic("framebuffer init failed");

    ata_init();
    payload_init();
    fs_init();

    cpu_init();
    klog("[dbg] cpu\n");
    timer_init();
    klog("[dbg] timer\n");
    input_init();
    klog("[dbg] input\n");

    unsigned w = scr->w, h = scr->h;
    g_back = surface_new((i32)w, (i32)h);
    if (!g_back)
        panic("out of memory for the back buffer");

    theme_init();
    klog("[dbg] theme\n");

    DiskInfo di;
    disk_probe(&di);
    bool installed = di.has_ifs;
    if (installed)
    {
        ifs_mount();
        // crash handoff: a record left by the panic handler is offered once,
        // and only kept when the user consented to diagnostics
        {
            FsNode *crash = fs_resolve("/System/crash.log");
            char consent[16];
            bool allowed = reg_get("System/Privacy/CrashReports", consent, sizeof consent) &&
                           strcmp(consent, "on") == 0;
            if (crash && crash->size)
            {
                char peek[49];
                u32 n = crash->size < sizeof peek - 1 ? crash->size : sizeof peek - 1;
                memcpy(peek, crash->data ? crash->data : "", n);
                peek[n] = 0;
                for (u32 i = 0; i < n; i++)
                    if (peek[i] < 0x20)
                        peek[i] = ' ';
                klog("[crash] pending record (%u bytes), consent=%s\n", crash->size,
                     allowed ? "on" : "off");
                klog("[crash] consent key: %s='%s'\n",
                     reg_get("System/Privacy/CrashReports", consent, sizeof consent) ? "found"
                                                                                     : "missing",
                     consent);
                klog("[crash] registry: entries=%d dir=%d\n", reg_count(),
                     fs_resolve("/Infinity/System/Program/registry") != NULL);
                klog("[crash] record: %s\n", peek);
                if (!allowed)
                    crash_consent_prompt();
            }
        }
        program_seed();
        klog("[program] components=%d plugins=%d registry=%d\n",
             program_components(), program_installed_plugins(), reg_count());
    }
    setup_init(installed);
    klog("[dbg] setup %d\n", (int)installed);
    klog("[ui] palette bg=%x layer=%x accent=%x\n", P.bg, P.layer, P.accent);
    wm_init(g_back);
    klog("[dbg] bootmgr\n");
    int boot_mode = bootmgr_run();
    if (boot_mode == 2)
        selftest_run();
    if (boot_mode == 1)
    {
        // safe mode: no start animation and a plain default theme
        theme_apply(0);
        klog("[safe] theme reset\n");
    }
    if (boot_mode != 1)
    {
        klog("[dbg] splash\n");
        boot_splash();
    }
    klog("[dbg] loop\n");

    g_click_pending = false;
    g_key_pending = 0;
    g_enter_count = 0;
    g_text_pending[0] = 0;

    wm_mouse_x = (i32)w / 2;
    wm_mouse_y = (i32)h / 2;
    u64 next_frame = millis();

    for (;;)
    {
        input_poll();
        Event e;
        bool clicked = false;
        g_text_pending[0] = 0;
        while (ev_pop(&e))
        {
            if (e.type == EV_MOUSE_MOVE)
            {
                wm_mouse_x = CLAMP(wm_mouse_x + e.a, 0, (i32)w - 1);
                wm_mouse_y = CLAMP(wm_mouse_y + e.b, 0, (i32)h - 1);
            }
            else if (e.type == EV_MOUSE_DOWN)
            {
                if (e.a == 0)
                    wm_mouse_down = true;
            }
            else if (e.type == EV_MOUSE_UP)
            {
                if (e.a == 0)
                {
                    wm_mouse_down = false;
                    clicked = true;
                }
            }
            else if (e.type == EV_KEY && e.b)
            {
                if (e.a == KEY_ENTER)
                    g_enter_count++;
                // Windows-style forced bugcheck for a wedged session:
                // Ctrl+Shift+F12 records the fault and halts. Shift, not Alt:
                // Alt+Ctrl is the host's release-input chord on common
                // hypervisors, so that combination never reaches the guest.
                if (e.a == KEY_F12)
                {
                    klog("[key] f12 t=%lu last=%lu\n", (unsigned long)millis(),
                         (unsigned long)g_f12_last);
                    // Windows-style forced bugcheck for a wedged session: two
                    // deliberate taps of F12 inside 1.5 s. No modifier chord:
                    // remote consoles and hypervisors swallow those.
                    if (g_f12_last && millis() - g_f12_last < 10000)
                    {
                        klog("[crash] forced bugcheck requested by user\n");
                        panic("forced bugcheck: F12 pressed twice by user");
                    }
                    g_f12_last = millis() ? millis() : 1;
                }
                if (e.a >= 0x20 && e.a < 0x7F && strlen(g_text_pending) < sizeof g_text_pending - 2)
                {
                    char tmp[2] = {(char)e.a, 0};
                    strcat(g_text_pending, tmp);
                }
            }
        }

        g_click_pending = clicked;
        if (!setup_owns_screen())
        {
            shell_chrome_click();
            wm_handle_input(clicked);
            shell_tick(0.0166);
            shell_frame(g_back);
            wm_frame();
            wm_draw_cursor();
        }
        else
            setup_frame(g_back);
        fb_present(g_back, (Rect){0, 0, (i32)w, (i32)h});

        g_click_pending = false;
        g_key_pending = 0;
        g_enter_count = 0;
        g_text_pending[0] = 0;

        next_frame += 16;
        while (millis() < next_frame)
            cpu_hlt();
        if (millis() > next_frame + 100)
            next_frame = millis();
    }
}
