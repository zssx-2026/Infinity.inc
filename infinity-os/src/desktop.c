#include "shell.h"
#include "kernel.h"
#include "sys.h"
#include "svg.h"
#include "version.h"
#include "theme.h"
#include "font.h"

extern Surface *g_back;
extern i32 wm_mouse_x, wm_mouse_y;
extern bool wm_mouse_down;
extern i32 g_wall_intensity;

// ---------------------------------------------------------------- wallpaper
static u16 g_ramp[1024];
static double g_wall_t;

static void ramp_init(void)
{
    static bool done;
    if (done)
        return;
    for (int i = 0; i < 1024; i++)
    {
        double p = (double)i / 1024.0;
        double v = 4.0 * p * (1.0 - p);   // smooth bump, no libm needed
        g_ramp[i] = (u16)(v * 255.0);
    }
    done = true;
}

static Surface *g_wall;
static int g_wall_dirty = 1;
static int g_wall_frames;

static void wallpaper_build(Surface *b);

static void draw_wallpaper(Surface *b)
{
    if (!g_wall || g_wall->w != b->w || g_wall->h != b->h)
    {
        if (g_wall)
            surface_free(g_wall);
        g_wall = surface_new(b->w, b->h);
        g_wall_dirty = 1;
    }
    if (g_wall_dirty || (++g_wall_frames % 180) == 0)
    {
        wallpaper_build(g_wall);
        g_wall_dirty = 0;
    }
    gfx_blit(b, 0, 0, g_wall);
    // slow moving light band over the cached wallpaper
    i32 band = (i32)((g_wall_t * 26.0)) % (b->h + 400) - 200;
    for (i32 y = 0; y < 260; y++)
    {
        i32 ty = band + y;
        if (ty < 0 || ty >= b->h)
            continue;
        u32 a = (u32)(26.0 * (1.0 - (double)y / 260.0));
        gfx_fill(b, (Rect){0, ty, b->w, 1}, (P.accent & 0xFFFFFF) | (a << 24));
    }
}

static void wallpaper_build(Surface *b)
{
    int w = b->w, h = b->h;
    u32 base_top = P.bg;
    u32 base_bot = P.bg2;
    u32 accent = gfx_lerp(P.accent, P.bg, 0.72);
    u32 accent2 = gfx_lerp(P.accent, P.bg, 0.9);
    i32 anim = (i32)(g_wall_t * 26.0);

    int strength = CLAMP(g_wall_intensity, 0, 100);
    for (int y = 0; y < h; y++)
    {
        u32 rowc = gfx_lerp(base_top, base_bot, (double)y / (double)h);
        int ry = y * 5 + anim;
        u32 *row = b->px + (usize)y * b->stride;
        for (int x = 0; x < w; x++)
        {
            int i1 = (x / 2 + ry) & 1023;
            int i2 = (x / 5 - ry * 2 + 300) & 1023;
            u32 v1 = g_ramp[i1];
            u32 v2 = g_ramp[i2];
            u32 c = rowc;
            if (v1 > 80)
                c = gfx_lerp(c, accent, (double)(v1 - 80) / 175.0 * (strength / 100.0) * 0.9);
            if (v2 > 140)
                c = gfx_lerp(c, accent2, (double)(v2 - 140) / 115.0 * (strength / 100.0) * 0.6);
            row[x] = c;
        }
    }
}

// --------------------------------------------------------------------- shell
typedef struct
{
    const char *name;
    const char *glyph;
} AppDef;

static const AppDef k_apps[] = {
    {"Files", "F"},      {"Terminal", ">_"},  {"Settings", "S"}, {"Editor", "E"},
    {"Monitor", "M"},    {"Calculator", "="}, {"About", "i"},  {"Store", "P"},
};

int g_app_count = (int)(sizeof(k_apps) / sizeof(k_apps[0]));

const char *app_name(int id) { return (id >= 0 && id < g_app_count) ? k_apps[id].name : "?"; }
const char *app_glyph(int id) { return (id >= 0 && id < g_app_count) ? k_apps[id].glyph : "?"; }

static bool g_start_open;
static double g_start_anim;
static double g_clock_t;
static char g_toast[128];
static double g_toast_until;

#define TASKBAR_H 48

// Windows 11 taskbar: a full-width strip docked to the bottom edge, with the
// start button and the app icons centred as one group and the clock at right.
static i32 taskbar_rect(Rect *r, int sw, int sh)
{
    r->w = sw;
    r->h = TASKBAR_H;
    r->x = 0;
    r->y = sh - TASKBAR_H;
    return sw;
}

void shell_toast(const char *msg)
{
    strncpy(g_toast, msg, sizeof g_toast - 1);
    g_toast[sizeof g_toast - 1] = 0;
    g_toast_until = g_clock_t + 3.0;
}

void shell_tick(double dt)
{
    g_wall_t += dt;
    g_clock_t += dt;
    if (g_start_open && g_start_anim < 1.0)
        g_start_anim = MIN(1.0, g_start_anim + dt * 7.0);
    if (!g_start_open && g_start_anim > 0.0)
        g_start_anim = MAX(0.0, g_start_anim - dt * 9.0);
}

static void draw_taskbar(Surface *b)
{
    Rect bar;
    taskbar_rect(&bar, b->w, b->h);
    gfx_fill(b, bar, (P.layer & 0xFFFFFF) | 0xF2000000u);
    gfx_hline(b, 0, b->w, bar.y, P.line);

    i32 group = 44 * (g_app_count + 1);
    i32 gx = (b->w - group) / 2;

    // start button leads the centred group
    Rect start = {gx, bar.y + (TASKBAR_H - 40) / 2, 40, 40};
    bool hover = rect_has(start, wm_mouse_x, wm_mouse_y);
    if (g_start_open || hover)
        gfx_round(b, start, 6, (P.accent & 0xFFFFFF) | (g_start_open ? 0x33000000u : 0x22000000u));
    text_center(b, font_get(19), start, P.accent, "\xE2\x88\x9E");

    for (int i = 0; i < g_app_count; i++)
    {
        Rect ic = {gx + 44 * (i + 1), bar.y + (TASKBAR_H - 40) / 2, 40, 40};
        bool hov = rect_has(ic, wm_mouse_x, wm_mouse_y);
        bool running = wm_find(i) != NULL;
        if (running || hov)
            gfx_round(b, ic, 6, (P.layer3 & 0xFFFFFF) | (running ? 0xCC000000u : 0x88000000u));
        Surface *ico = icon_for_app(i, 24);
        if (ico)
            gfx_blit_alpha(b, ic.x + 8, ic.y + 8, ico, 255);
        else
            text_center(b, font_get(13), ic, running ? P.accent : P.text2, app_glyph(i));
        if (running)
            gfx_round(b, (Rect){ic.x + 15, ic.y + ic.h + 2, 10, 3}, 2, P.accent);
    }

    // clock
    int hh, mm, ss, yy, mo, dd;
    rtc_read(&yy, &mo, &dd, &hh, &mm, &ss, NULL);
    static const char *wd[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"};
    int wday = 0;
    rtc_read(NULL, NULL, NULL, NULL, NULL, NULL, &wday);
    char clock[32];
    snprintf(clock, sizeof clock, "%02d:%02d", hh, mm);
    char date[32];
    snprintf(date, sizeof date, "%s %02d/%02d", wd[(wday + 6) % 7], dd, mo);
    Rect clk = {bar.x + bar.w - 116, bar.y + 6, 104, 40};
    text_right(b, font_get(15), (Rect){clk.x, clk.y + 2, clk.w, 18}, P.text, clock);
    text_right(b, font_get(13), (Rect){clk.x, clk.y + 20, clk.w, 16}, P.text3, date);
}

static void draw_start_menu(Surface *b)
{
    if (g_start_anim <= 0.01)
        return;
    double a = ease_out(g_start_anim);
    Rect bar;
    taskbar_rect(&bar, b->w, b->h);
    i32 w = 620, h = 470;
    Rect m = {(b->w - w) / 2, bar.y - h - 12 + (i32)((1.0 - a) * 26.0), w, h};
    gfx_shadow(b, m, 12, 26, 10, 0x45000000u);
    gfx_round(b, m, 14, (P.layer & 0xFFFFFF) | 0xFA000000u);
    gfx_round_border(b, m, 14, 1, P.line_strong);
    gfx_round(b, (Rect){m.x + 22, m.y + 18, m.w - 44, 34}, 17, (P.layer3 & 0xFFFFFF) | 0xFF000000u);
    text(b, font_get(13), m.x + 58, m.y + 26, P.text3, "Search apps");

    char hi[96];
    snprintf(hi, sizeof hi, "Infinity " INFINITY_VERSION_FULL);
    text(b, font_get(19), m.x + 22, m.y + 20, P.text, hi);
    text(b, font_get(13), m.x + 22, m.y + 48, P.text3, "All applications");

    for (int i = 0; i < g_app_count; i++)
    {
        Rect ic = {m.x + 22 + (i % 5) * 116, m.y + 78 + (i / 5) * 104, 104, 92};
        bool hov = rect_has(ic, wm_mouse_x, wm_mouse_y);
        if (hov)
            gfx_round(b, ic, 14, (P.layer3 & 0xFFFFFF) | 0xB0000000u);
        Rect box = {ic.x + 31, ic.y + 10, 48, 48};
        gfx_round(b, box, 10, (P.layer3 & 0xFFFFFF) | 0xDD000000u);
        Surface *ico = icon_for_app(i, 30);
        if (ico)
            gfx_blit_alpha(b, box.x + 9, box.y + 9, ico, 255);
        else
            text_center(b, font_get(19), box, P.accent, app_glyph(i));
        text_center(b, font_get(13), (Rect){ic.x, ic.y + 60, ic.w, 18}, P.text2, app_name(i));
    }

    // footer: account row on the left, power control on the right
    gfx_hline(b, m.x + 16, m.x + m.w - 16, m.y + m.h - 62, P.line);
    Rect av = {m.x + 24, m.y + m.h - 48, 32, 32};
    gfx_circle(b, av.x + 16, av.y + 16, 16, P.accent);
    text_center(b, font_get(13), av, RGB(255, 255, 255), "U");
    text(b, font_get(13), av.x + 44, av.y + 8, P.text, "user");
    Rect pwrb = {m.x + m.w - 60, m.y + m.h - 48, 32, 32};
    bool hpw = rect_has(pwrb, wm_mouse_x, wm_mouse_y);
    if (hpw)
        gfx_round(b, pwrb, 6, (P.layer3 & 0xFFFFFF) | 0xFF000000u);
    gfx_fill(b, (Rect){pwrb.x + 15, pwrb.y + 7, 2, 9}, P.text2);
    gfx_fill(b, (Rect){pwrb.x + 10, pwrb.y + 12, 12, 2}, P.text2);

    gfx_hline(b, m.x + 16, m.x + m.w - 16, m.y + m.h - 58, P.line);
    Rect power = {m.x + 20, m.y + m.h - 44, 120, 32};
    bool hp = rect_has(power, wm_mouse_x, wm_mouse_y);
    if (hp)
        gfx_round(b, power, 9, (P.bad & 0xFFFFFF) | 0x88000000u);
    text_center(b, font_get(13), power, hp ? RGB(255, 255, 255) : P.text2, "Shut down");
    Rect restart = {m.x + 148, m.y + m.h - 44, 120, 32};
    bool hr = rect_has(restart, wm_mouse_x, wm_mouse_y);
    if (hr)
        gfx_round(b, restart, 9, (P.layer3 & 0xFFFFFF) | 0xB0000000u);
    text_center(b, font_get(13), restart, hr ? P.text : P.text2, "Restart");
}

static void draw_desktop_icons(Surface *b)
{
    static const int ids[] = {0, 1, 2};
    for (int i = 0; i < 3; i++)
    {
        int app = ids[i];
        Rect r = {48, 60 + i * 110, 108, 96};
        bool hov = rect_has(r, wm_mouse_x, wm_mouse_y);
        if (hov)
            gfx_round(b, r, 14, (P.layer & 0xFFFFFF) | 0x44000000u);
        Rect box = {r.x + 30, r.y + 6, 48, 48};
        gfx_round(b, box, 10, (P.layer & 0xFFFFFF) | 0xE8000000u);
        gfx_round_border(b, box, 12, 1, P.line_strong);
        Surface *ico = icon_for_app(app, 30);
        if (ico)
            gfx_blit_alpha(b, box.x + 9, box.y + 9, ico, 255);
        else
            text_center(b, font_get(19), box, P.accent, app_glyph(app));
        text_center(b, font_get(13), (Rect){r.x, r.y + 60, r.w, 20}, P.text, app_name(app));
    }
}

static void draw_toast(Surface *b)
{
    if (g_clock_t > g_toast_until || !g_toast[0])
        return;
    Font *f = font_get(13);
    i32 w = text_w(f, g_toast) + 36;
    Rect r = {(b->w - w) / 2, 34, w, 42};
    gfx_shadow(b, r, 14, 18, 6, 0x66000000u);
    gfx_round(b, r, 14, (P.layer & 0xFFFFFF) | 0xF0000000u);
    gfx_round_border(b, r, 14, 1, P.line_strong);
    text_center(b, f, r, P.text, g_toast);
}

void shell_frame(Surface *back)
{
    draw_wallpaper(back);
    draw_desktop_icons(back);
    draw_taskbar(back);
    draw_start_menu(back);
    draw_toast(back);
}

bool shell_chrome_click(void)
{
    Rect b = {0, 0, g_back->w, g_back->h};
    Rect bar;
    taskbar_rect(&bar, b.w, b.h);

    i32 group_x = (b.w - 44 * (g_app_count + 1)) / 2;
    Rect start = {group_x, bar.y + (TASKBAR_H - 40) / 2, 40, 40};
    if (rect_has(start, wm_mouse_x, wm_mouse_y))
    {
        g_start_open = !g_start_open;
        return true;
    }
    for (int i = 0; i < g_app_count; i++)
    {
        Rect ic = {group_x + 44 * (i + 1), bar.y + (TASKBAR_H - 40) / 2, 40, 40};
        if (rect_has(ic, wm_mouse_x, wm_mouse_y))
        {
            shell_launch_app(i);
            return true;
        }
    }

    if (g_start_anim > 0.5)
    {
        i32 w = 620, h = 470;
        Rect m = {(b.w - w) / 2, bar.y - h - 12, w, h};
        if (rect_has(m, wm_mouse_x, wm_mouse_y))
        {
            for (int i = 0; i < g_app_count; i++)
            {
                Rect ic = {m.x + 22 + (i % 5) * 116, m.y + 78 + (i / 5) * 104, 104, 92};
                if (rect_has(ic, wm_mouse_x, wm_mouse_y))
                {
                    shell_launch_app(i);
                    g_start_open = false;
                    return true;
                }
            }
            Rect power = {m.x + 20, m.y + m.h - 44, 120, 32};
            if (rect_has(power, wm_mouse_x, wm_mouse_y))
            {
                shell_request_reboot(false);
                return true;
            }
            Rect restart = {m.x + 148, m.y + m.h - 44, 120, 32};
            if (rect_has(restart, wm_mouse_x, wm_mouse_y))
            {
                shell_request_reboot(true);
                return true;
            }
            return true;
        }
        g_start_open = false;
    }

    for (int i = 0; i < 3; i++)
    {
        Rect r = {48, 60 + i * 110, 108, 96};
        if (rect_has(r, wm_mouse_x, wm_mouse_y))
        {
            shell_launch_app(i);
            return true;
        }
    }
    return false;
}
