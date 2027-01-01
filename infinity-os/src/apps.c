#include "kernel.h"
#include "shell.h"
#include "wm.h"
#include "ui.h"
#include "fs.h"
#include "theme.h"
#include "sys.h"
#include "ata.h"
#include "payload.h"
#include "bootinfo.h"
#include "program.h"
#include "version.h"
#include "reg.h"
#include "disk.h"

bool g_animations = true;
i32 g_wall_intensity = 70;
static char g_update_msg[96];
static double g_update_until;

// ------------------------------------------------------------------ terminal
#define TERM_LINES 220
#define TERM_COLS 128

typedef struct
{
    char lines[TERM_LINES][TERM_COLS];
    int head, count;
    char input[128];
    FsNode *cwd;
    int scroll;
} TermState;

static TermState T;

static void term_push(const char *s)
{
    strncpy(T.lines[T.head], s, TERM_COLS - 1);
    T.lines[T.head][TERM_COLS - 1] = 0;
    T.head = (T.head + 1) % TERM_LINES;
    if (T.count < TERM_LINES)
        T.count++;
    T.scroll = 0;
}

static void term_printf(const char *fmt, ...)
{
    char buf[TERM_COLS];
    __builtin_va_list ap;
    __builtin_va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    __builtin_va_end(ap);
    term_push(buf);
}

static void cmd_line(const char *cmd);

static void term_exec(const char *line)
{
    char buf[TERM_COLS];
    snprintf(buf, sizeof buf, "> %s", line);
    term_push(buf);
    if (line[0])
        cmd_line(line);
}

static FsNode *arg_path(const char *arg, char *out, int cap)
{
    if (arg[0] == '/')
    {
        strncpy(out, arg, (usize)cap);
        return fs_resolve(out);
    }
    char base[256];
    fs_path(T.cwd, base, sizeof base);
    if (strcmp(base, "/") == 0)
        snprintf(out, (usize)cap, "/%s", arg);
    else
        snprintf(out, (usize)cap, "%s/%s", base, arg);
    return fs_resolve(out);
}

static void cmd_line(const char *line)
{
    char cmd[64] = {0}, arg[160] = {0};
    i32 i = 0, j = 0;
    while (line[i] == ' ')
        i++;
    while (line[i] && line[i] != ' ' && j < 63)
        cmd[j++] = line[i++];
    cmd[j] = 0;
    while (line[i] == ' ')
        i++;
    j = 0;
    while (line[i] && j < 159)
        arg[j++] = line[i++];
    arg[j] = 0;

    if (!cmd[0])
        return;
    if (strcmp(cmd, "help") == 0)
    {
        term_push("commands: help ls cd cat write mkdir rm clear theme mem time");
        term_push("          neofetch reboot shutdown about store reg plugins update");
    }
    else if (strcmp(cmd, "ls") == 0)
    {
        FsNode *d = arg[0] ? fs_resolve(arg) : T.cwd;
        if (!d || !d->dir)
        {
            term_push("not a directory");
            return;
        }
        int n = fs_count(d);
        term_printf("%d entries", n);
        char row[TERM_COLS];
        row[0] = 0;
        for (FsNode *c = d->child; c; c = c->next)
        {
            char item[80];
            snprintf(item, sizeof item, "%s%s  ", c->name, c->dir ? "/" : "");
            if (strlen(row) + strlen(item) > 110)
            {
                term_push(row);
                row[0] = 0;
            }
            strcat(row, item);
        }
        if (row[0])
            term_push(row);
    }
    else if (strcmp(cmd, "cd") == 0)
    {
        if (!arg[0])
        {
            T.cwd = fs_root();
            return;
        }
        char p[256];
        FsNode *n = arg_path(arg, p, sizeof p);
        if (!n || !n->dir)
            term_push("no such directory");
        else
            T.cwd = n;
    }
    else if (strcmp(cmd, "cat") == 0)
    {
        char p[256];
        FsNode *n = arg_path(arg, p, sizeof p);
        if (!n || n->dir)
        {
            term_push("no such file");
            return;
        }
        const char *s = n->data ? n->data : "";
        while (*s)
        {
            char row[TERM_COLS];
            int k = 0;
            while (*s && *s != '\n' && k < TERM_COLS - 1)
                row[k++] = *s++;
            row[k] = 0;
            if (*s == '\n')
                s++;
            term_push(row);
        }
    }
    else if (strcmp(cmd, "write") == 0)
    {
        char name[80] = {0}, text[160] = {0};
        i32 k = 0, m = 0;
        while (arg[k] && arg[k] != ' ' && k < 79)
            name[k] = arg[k], k++;
        while (arg[k] == ' ')
            k++;
        while (arg[k] && m < 159)
            text[m++] = arg[k++];
        if (!name[0])
        {
            term_push("usage: write <file> <text>");
            return;
        }
        char p[256];
        FsNode *n = arg_path(name, p, sizeof p);
        if (!n)
        {
            char base[64];
            strncpy(base, name, sizeof base - 1);
            base[sizeof base - 1] = 0;
            n = fs_create(T.cwd, base, false);
        }
        if (n && fs_write(n, text, (u32)strlen(text)))
            term_printf("wrote %d bytes to %s", (int)strlen(text), name);
        else
            term_push("write failed");
    }
    else if (strcmp(cmd, "mkdir") == 0)
    {
        if (!arg[0])
        {
            term_push("usage: mkdir <name>");
            return;
        }
        if (fs_create(T.cwd, arg, true))
            term_printf("created %s", arg);
        else
            term_push("mkdir failed");
    }
    else if (strcmp(cmd, "rm") == 0)
    {
        char p[256];
        FsNode *n = arg_path(arg, p, sizeof p);
        if (!n || n == fs_root())
            term_push("cannot remove");
        else
        {
            fs_remove(n);
            term_push("removed");
        }
    }
    else if (strcmp(cmd, "clear") == 0)
    {
        T.count = 0;
        T.head = 0;
    }
    else if (strcmp(cmd, "theme") == 0)
    {
        theme_cycle();
        term_printf("theme: %s", P.name);
    }
    else if (strcmp(cmd, "mem") == 0)
    {
        term_printf("heap used: %lu KB of %lu KB", (u64)(mm_used_bytes() / 1024),
                    (u64)(mm_total_bytes() / 1024));
    }
    else if (strcmp(cmd, "time") == 0)
    {
        int y, mo, d, h, mi, s;
        rtc_read(&y, &mo, &d, &h, &mi, &s, NULL);
        term_printf("%04d-%02d-%02d %02d:%02d:%02d", y, mo, d, h, mi, s);
    }
    else if (strcmp(cmd, "neofetch") == 0)
    {
        BootInfo *bi = boot_info();
        term_push("        Infinity OS " INFINITY_VERSION_FULL);
        term_printf("        kernel    infinity 1.0 (%s)", "x86_64");
        term_printf("        display   %ux%u @%u", bi->fb_width, bi->fb_height, bi->fb_bpp);
        term_printf("        memory    %lu MB", (u64)(mm_total_bytes() / (1024 * 1024)));
        term_printf("        uptime    %lu s", (u64)(timer_ticks() / 1000));
        term_printf("        theme     %s", P.name);
    }
    else if (strcmp(cmd, "reboot") == 0)
        shell_request_reboot(true);
    else if (strcmp(cmd, "shutdown") == 0)
        shell_request_reboot(false);
    else if (strcmp(cmd, "about") == 0)
        shell_launch_app(6);
    else if (strcmp(cmd, "store") == 0)
    {
        if (str_starts(arg, "install ") && arg[8])
        {
            if (store_install(arg + 8))
                term_printf("%s installed", arg + 8);
            else
                term_printf("install failed: %s", arg + 8);
        }
        else
        {
            for (int i = 0; i < store_count(); i++)
            {
                StoreItem it;
                if (store_item(i, &it))
                    term_printf("  %-12s %s  v%s  %s", it.id, it.name, it.version,
                                it.installed ? "[installed]" : "");
            }
            term_push("usage: store install <id>");
        }
    }
    else if (strcmp(cmd, "reg") == 0)
    {
        char listing[512];
        if (!arg[0])
        {
            int n = reg_list(listing, sizeof listing, 24);
            term_printf("%d keys: %s", n, listing);
        }
        else
        {
            char key[96];
            strncpy(key, arg, sizeof key - 1);
            key[sizeof key - 1] = 0;
            for (usize i = 0; key[i]; i++)
                if (key[i] == '.')
                    key[i] = '/';
            char val[96];
            char *eq = strchr(key, '=');
            if (eq)
            {
                *eq = 0;
                char k2[96];
                strncpy(k2, key, sizeof k2 - 1);
                k2[sizeof k2 - 1] = 0;
                for (usize i = 0; k2[i]; i++)
                    if (k2[i] == '.')
                        k2[i] = '/';
                while (*(eq + 1) == ' ')
                    eq++;
                bool ok = reg_put(k2, eq + 1);
                term_printf("%s = %s  (%s)", k2, eq + 1, ok ? "written" : "failed");
            }
            else if (reg_get(key, val, sizeof val))
                term_printf("%s = %s", arg, val);
            else
                term_printf("%s: not found", arg);
        }
    }
    else if (strcmp(cmd, "plugins") == 0)
    {
        term_printf("installed plugins: %d", program_installed_plugins());
        term_printf("components: %d   registry: %d", program_components(), reg_count());
    }
    else if (strcmp(cmd, "update") == 0)
    {
        char msg[96];
        program_check_update(msg, sizeof msg);
        term_printf("%s", msg);
    }
    else
        term_printf("unknown command: %s", cmd);
}

static void terminal_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    Rect body = {0, top, s->w, s->h - top};
    gfx_fill(s, body, 0xF00A0C14);

    Font *f = font_get(13);
    i32 lh = f->line_height + 1;
    i32 rows = (body.h - 44) / lh;

    i32 start = T.count > rows ? T.count - rows : 0;
    for (i32 i = 0; i < rows && start + i < T.count; i++)
    {
        int idx = (T.head - T.count + start + i);
        while (idx < 0)
            idx += TERM_LINES;
        idx %= TERM_LINES;
        u32 col = P.text;
        if (T.lines[idx][0] == '>')
            col = P.accent;
        else if (str_starts(T.lines[idx], "unknown"))
            col = P.bad;
        text(s, f, 16, top + 14 + i * lh, col, T.lines[idx]);
    }

    // prompt line
    char prompt[300];
    char cwd[200];
    fs_path(T.cwd, cwd, sizeof cwd);
    snprintf(prompt, sizeof prompt, "%s> %s", cwd, T.input);
    Rect in = {0, s->h - 34, s->w, 34};
    gfx_fill(s, in, 0xFF12141E);
    text(s, f, 16, in.y + 8, P.text3, prompt);

    if (U.text && *U.text && strlen(T.input) < sizeof T.input - 1)
        strcat(T.input, U.text);
    if (U.key == KEY_BACKSPACE && T.input[0])
        T.input[strlen(T.input) - 1] = 0;
    if (U.key == KEY_ENTER)
    {
        term_exec(T.input);
        T.input[0] = 0;
    }
}

// -------------------------------------------------------------------- files
static FsNode *g_files_cwd;

static void files_draw(Window *w)
{
    if (!g_files_cwd)
        g_files_cwd = fs_root();
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    char path[256];
    fs_path(g_files_cwd, path, sizeof path);
    text(s, font_get(13), 18, top + 12, P.text3, path);
    gfx_hline(s, 0, s->w, top + 34, P.line);

    i32 y = top + 48;
    i32 row = 0;
    for (FsNode *c = g_files_cwd->child; c && y < s->h - 20; c = c->next, row++)
    {
        Rect r = {8, y, s->w - 16, 42};
        bool hov = rect_has((Rect){r.x + w->r.x, r.y + w->r.y, r.w, r.h}, wm_mouse_x, wm_mouse_y);
        if (hov)
            gfx_round(s, r, 10, (P.layer3 & 0xFFFFFF) | 0x80000000u);
        Rect box = {r.x + 8, r.y + 5, 32, 32};
        gfx_round(s, box, 9, (P.accent & 0xFFFFFF) | 0x20000000u);
        text_center(s, font_get(13), box, P.accent, c->dir ? "/" : ".");
        text(s, font_get(15), r.x + 52, r.y + 12, P.text, c->name);
        char info[48];
        if (c->dir)
            snprintf(info, sizeof info, "%d items", fs_count(c));
        else
            snprintf(info, sizeof info, "%u B", c->size);
        text_right(s, font_get(13), (Rect){r.x, r.y + 12, r.w - 12, 20}, P.text3, info);

        if (hov && U.clicked)
        {
            if (c->dir)
                g_files_cwd = c;
            else
            {
                shell_launch_app(3);
                extern void editor_open(FsNode *f);
                editor_open(c);
            }
        }
        y += 46;
    }

    if (g_files_cwd->parent)
    {
        Rect up = {10, top + 6, 26, 24};
        if (rect_has((Rect){up.x + w->r.x, up.y + w->r.y, up.w, up.h}, wm_mouse_x, wm_mouse_y))
            gfx_round(s, up, 8, (P.layer3 & 0xFFFFFF) | 0x99000000u);
        text_center(s, font_get(13), up, P.text2, "^");
        if (U.clicked && rect_has((Rect){up.x + w->r.x, up.y + w->r.y, up.w, up.h}, wm_mouse_x,
                                  wm_mouse_y))
            g_files_cwd = g_files_cwd->parent;
    }
}

// ----------------------------------------------------------------- settings
static const u32 k_accents[] = {0x7C6CFF, 0x3E8BFF, 0x33D6A6, 0xFF7A45,
                                0xFF3DDA, 0x8B93A6, 0xE5C07B, 0x5FD068};

static void settings_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    i32 x = 24, y = top + 18, cw = s->w - 48;

    ui_card((Rect){x - 8, y - 8, cw + 16, 150});
    text(s, font_get(15), x + 8, y + 4, P.text, "Appearance");
    text(s, font_get(13), x + 8, y + 26, P.text3, "Themes change every surface instantly.");
    const char *names[16];
    int n = theme_count();
    for (int i = 0; i < n; i++)
        names[i] = theme_name(i);
    int sel = ui_choices(x + 8, y + 48, cw - 32, names, n, g_theme_index, 4);
    if (sel != g_theme_index)
        theme_apply(sel);

    y += 160;
    ui_card((Rect){x - 8, y - 8, cw + 16, 96});
    text(s, font_get(15), x + 8, y + 4, P.text, "Accent");
    for (int i = 0; i < 8; i++)
    {
        Rect c = {x + 8 + i * 46, y + 34, 34, 34};
        bool over = rect_has((Rect){c.x + w->r.x, c.y + w->r.y, c.w, c.h}, wm_mouse_x, wm_mouse_y);
        gfx_round(s, c, 10, k_accents[i]);
        if (P.accent == k_accents[i])
            gfx_round_border(s, c, 10, 2, RGB(255, 255, 255));
        if (over && U.clicked)
        {
            P.accent = k_accents[i];
            P.accent_hover = gfx_lerp(k_accents[i], 0xFFFFFF, 0.18);
            P.accent_soft = gfx_lerp(k_accents[i], P.bg, g_dark ? 0.82 : 0.86);
            P.accent_border = gfx_lerp(k_accents[i], P.bg, 0.55);
        }
    }

    y += 106;
    ui_card((Rect){x - 8, y - 8, cw + 16, 196});
    text(s, font_get(15), x + 8, y + 4, P.text, "Motion and comfort");
    ui_toggle(x + 8, y + 30, cw - 32, "Window animation", "Fade and scale when windows open", &g_animations);
    i32 val = g_wall_intensity;
    text(s, font_get(15), x + 8, y + 100, P.text, "Wallpaper intensity");
    ui_slider(x + 240, y + 96, cw - 280, &val, 0, 100);
    g_wall_intensity = val;
    char pct[16];
    snprintf(pct, sizeof pct, "%d%%", val);
    text_right(s, font_get(13), (Rect){x, y + 100, cw - 24, 20}, P.text3, pct);

    y += 206;
    ui_card((Rect){x - 8, y - 8, cw + 16, 150});
    text(s, font_get(15), x + 8, y + 4, P.text, "系统");
    char sysinfo[128];
    snprintf(sysinfo, sizeof sysinfo, "版本 %s  ·  组件 %d  ·  注册表 %d 项  ·  插件 %d",
             program_version(), program_components(), reg_count(), program_installed_plugins());
    text(s, font_get(13), x + 8, y + 28, P.text3, sysinfo);
    Rect updbtn = {x + 8, y + 56, 132, 34};
    if (ui_button(updbtn, "检查更新", false))
    {
        char msg[96];
        program_check_update(msg, sizeof msg);
        snprintf(g_update_msg, sizeof g_update_msg, "%s", msg);
        g_update_until = (double)timer_ticks() + 5000.0;
    }
    if (g_update_msg[0] && (double)timer_ticks() < g_update_until)
        text(s, font_get(13), x + 156, y + 66, P.ok, g_update_msg);
    else
        text(s, font_get(13), x + 156, y + 66, P.text3, "离线检查，读取本机实验版本号");

    y += 160;
    ui_card((Rect){x - 8, y - 8, cw + 16, 96});
    text(s, font_get(15), x + 8, y + 4, P.text, "隐私");
    char crash_val[16];
    bool crash_on = reg_get("System/Privacy/CrashReports", crash_val, sizeof crash_val) &&
                    strcmp(crash_val, "on") == 0;
    if (ui_toggle(x + 8, y + 30, cw - 32, "发送错误报告",
                  "异常终止后保留诊断记录，下次启动时询问", &crash_on))
    {
        reg_put("System/Privacy/CrashReports", crash_on ? "on" : "off");
        ifs_save_tree();
    }

    y += 106;
    text(s, font_get(13), x + 8, y, P.text3, "Infinity OS " INFINITY_VERSION_FULL "  -  all settings apply immediately");
}

// ------------------------------------------------------------------ monitor
static void monitor_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    BootInfo *bi = boot_info();
    u32 used = (u32)mm_used_bytes();
    u32 total = (u32)mm_total_bytes();

    Rect card = {16, top + 14, s->w - 32, 108};
    ui_card(card);
    text(s, font_get(13), card.x + 16, card.y + 12, P.text3, "Memory in use");
    char buf[80];
    snprintf(buf, sizeof buf, "%u MB / %u MB", used / (1024 * 1024), total / (1024 * 1024));
    text(s, font_get(19), card.x + 16, card.y + 32, P.text, buf);
    ui_progress((Rect){card.x + 16, card.y + 72, card.w - 32, 12}, total ? (double)used / total : 0);

    Rect c2 = {16, top + 132, s->w - 32, 96};
    ui_card(c2);
    text(s, font_get(13), c2.x + 16, c2.y + 12, P.text3, "System");
    snprintf(buf, sizeof buf, "%ux%u  -  %u bpp", bi->fb_width, bi->fb_height, bi->fb_bpp);
    text(s, font_get(15), c2.x + 16, c2.y + 34, P.text, buf);
    snprintf(buf, sizeof buf, "uptime %lu s   windows %d", (u64)(timer_ticks() / 1000), wm_count());
    text(s, font_get(13), c2.x + 16, c2.y + 60, P.text2, buf);

    Rect c3 = {16, top + 240, s->w - 32, 84};
    ui_card(c3);
    text(s, font_get(13), c3.x + 16, c3.y + 12, P.text3, "Storage");
    snprintf(buf, sizeof buf, "A: in-memory %u KB", fs_used() / 1024);
    text(s, font_get(15), c3.x + 16, c3.y + 34, P.text, buf);
}

// -------------------------------------------------------------------- about
static void about_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    Rect logo = {s->w / 2 - 34, top + 26, 68, 68};
    gfx_shadow(s, logo, 20, 18, 6, 0x66000000u);
    gfx_round(s, logo, 20, P.accent);
    text_center(s, font_get(27), logo, RGB(255, 255, 255), "\xE2\x88\x9E");

    text_center(s, font_get(27), (Rect){0, top + 108, s->w, 40}, P.text, "Infinity OS");
    text_center(s, font_get(13), (Rect){0, top + 146, s->w, 20}, P.text3, INFINITY_VERSION_FULL "  -  build from scratch");

    BootInfo *bi = boot_info();
    char buf[96];
    i32 y = top + 184;
    const char *rows[][2] = {
        {"Kernel", "infinity 1.0 (x86_64)"},
        {"Display", buf},
        {"Memory", "256 MB minimum"},
        {"Boot", "own loader, own kernel"},
    };
    snprintf(buf, sizeof buf, "%ux%u", bi->fb_width, bi->fb_height);
    for (int i = 0; i < 4; i++)
    {
        Rect r = {26, y, s->w - 52, 34};
        if (i % 2 == 0)
            gfx_round(s, r, 10, (P.layer2 & 0xFFFFFF) | 0x50000000u);
        text(s, font_get(13), r.x + 14, r.y + 9, P.text3, rows[i][0]);
        text_right(s, font_get(13), (Rect){r.x, r.y + 9, r.w - 14, 20}, P.text2, rows[i][1]);
        y += 38;
    }
    text_center(s, font_get(13), (Rect){0, s->h - 40, s->w, 20}, P.text3,
                "written by InfinityOS Designer");
}

// ------------------------------------------------------------------- editor
static FsNode *g_edit_file;
static char g_edit_buf[8192];

void editor_open(FsNode *f)
{
    g_edit_file = f;
    if (f && f->data)
    {
        u32 n = MIN(f->size, (u32)sizeof g_edit_buf - 1);
        memcpy(g_edit_buf, f->data, n);
        g_edit_buf[n] = 0;
    }
    else
        g_edit_buf[0] = 0;
}

static void editor_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    char title[128];
    snprintf(title, sizeof title, "%s", g_edit_file ? g_edit_file->name : "untitled.txt");
    text(s, font_get(13), 18, top + 10, P.text3, title);

    Rect save = {s->w - 96, top + 6, 80, 28};
    if (ui_button(save, "Save", false))
    {
        if (!g_edit_file)
            g_edit_file = fs_create(fs_root(), "untitled.txt", false);
        if (g_edit_file)
            fs_write(g_edit_file, g_edit_buf, (u32)strlen(g_edit_buf));
        shell_toast("Saved");
    }

    Rect body = {14, top + 42, s->w - 28, s->h - top - 56};
    gfx_round(s, body, 10, (P.layer2 & 0xFFFFFF) | 0xE8000000u);
    Font *f = font_get(15);
    i32 lh = f->line_height + 2;
    i32 y = body.y + 12;
    const char *p = g_edit_buf;
    while (*p && y < body.y + body.h - lh)
    {
        char line[128];
        int k = 0;
        while (*p && *p != '\n' && k < 127)
            line[k++] = *p++;
        line[k] = 0;
        if (*p == '\n')
            p++;
        text(s, f, body.x + 12, y, P.text, line);
        y += lh;
    }

    if (U.text && *U.text && strlen(g_edit_buf) < sizeof g_edit_buf - 2)
        strcat(g_edit_buf, U.text);
    if (U.key == KEY_ENTER && strlen(g_edit_buf) < sizeof g_edit_buf - 2)
        strcat(g_edit_buf, "\n");
    if (U.key == KEY_BACKSPACE)
    {
        usize n = strlen(g_edit_buf);
        if (n)
            g_edit_buf[n - 1] = 0;
    }
}

// --------------------------------------------------------------- calculator
static char g_calc_disp[32] = "0";
static i64 g_calc_acc;
static char g_calc_op;
static bool g_calc_fresh;

static void calc_apply(void)
{
    i64 v = atoi(g_calc_disp);
    if (g_calc_op == '+')
        g_calc_acc += v;
    else if (g_calc_op == '-')
        g_calc_acc -= v;
    else if (g_calc_op == '*')
        g_calc_acc *= v;
    else if (g_calc_op == '/')
        g_calc_acc = v ? g_calc_acc / v : 0;
    else
        g_calc_acc = v;
    itoa(g_calc_acc, g_calc_disp, 10);
    g_calc_fresh = true;
}

static void calc_key(const char *k)
{
    if (k[0] >= '0' && k[0] <= '9')
    {
        if (g_calc_fresh)
        {
            g_calc_disp[0] = 0;
            g_calc_fresh = false;
        }
        if (strlen(g_calc_disp) < 12)
            strcat(g_calc_disp, k);
    }
    else if (k[0] == 'C')
    {
        g_calc_disp[0] = '0';
        g_calc_disp[1] = 0;
        g_calc_acc = 0;
        g_calc_op = 0;
    }
    else if (k[0] == '=')
        calc_apply();
    else
    {
        calc_apply();
        g_calc_op = k[0];
    }
}

static void calc_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    Rect display = {16, top + 16, s->w - 32, 72};
    gfx_round(s, display, 12, (P.layer2 & 0xFFFFFF) | 0xE8000000u);
    text_right(s, font_get(27), (Rect){display.x, display.y + 16, display.w - 18, 40}, P.text,
               g_calc_disp);

    static const char *keys[] = {"7", "8", "9", "/", "4", "5", "6", "*",
                                 "1", "2", "3", "-", "0", "C", "=", "+"};
    i32 gw = 64, gh = 54, gap = 10;
    for (int i = 0; i < 16; i++)
    {
        Rect r = {16 + (i % 4) * (gw + gap), top + 104 + (i / 4) * (gh + gap), gw, gh};
        bool over = rect_has((Rect){r.x + w->r.x, r.y + w->r.y, r.w, r.h}, wm_mouse_x, wm_mouse_y);
        u32 bg = (P.layer2 & 0xFFFFFF) | 0xE0000000u;
        if (keys[i][0] == '=')
            bg = P.accent;
        if (over)
            bg = keys[i][0] == '=' ? P.accent_hover : (P.layer3 & 0xFFFFFF) | 0xF0000000u;
        gfx_round(s, r, 12, bg);
        text_center(s, font_get(19), r, keys[i][0] == '=' ? RGB(255, 255, 255) : P.text, keys[i]);
        if (over && U.clicked)
            calc_key(keys[i]);
    }
}

// -------------------------------------------------------------------- store
static void store_draw(Window *w)
{
    Surface *s = w->buf;
    i32 top = WM_HEADER;
    i32 x = 20;
    i32 y = top + 16;
    i32 cw = s->w - 40;

    ui_card((Rect){x - 8, y - 8, cw + 16, 74});
    text(s, font_get(15), x + 6, y + 4, P.text, "插件商店");
    text(s, font_get(13), x + 6, y + 26, P.text3,
         "目录来自 github.com/zssx-2026/infinity-store-awesome");
    char buf[64];
    snprintf(buf, sizeof buf, "已安装 %d 个插件", program_installed_plugins());
    text_right(s, font_get(13), (Rect){x, y + 26, cw - 6, 20}, P.text2, buf);

    y += 84;
    int n = store_count();
    for (int i = 0; i < n; i++)
    {
        StoreItem it;
        if (!store_item(i, &it))
            continue;
        Rect card = {x - 8, y - 8, cw + 16, 66};
        ui_card(card);
        text(s, font_get(15), x + 6, y + 2, P.text, it.name);
        text(s, font_get(13), x + 6, y + 24, P.text3, it.desc);
        char meta[64];
        snprintf(meta, sizeof meta, "%s  ·  v%s", it.id, it.version);
        text(s, font_get(13), x + 6, y + 42, P.text3, meta);

        Rect btn = {card.x + card.w - 108, card.y + 18, 92, 32};
        if (it.installed)
            text_right(s, font_get(13), (Rect){x, y + 20, cw - 12, 20}, P.ok, "已安装");
        else if (ui_button(btn, "安装", true))
        {
            if (store_install(it.id))
            {
                snprintf(g_update_msg, sizeof g_update_msg, "%s 已安装", it.name);
                g_update_until = (double)timer_ticks() + 3000.0;
            }
        }
        y += 74;
    }

    if (g_update_msg[0] && (double)timer_ticks() < g_update_until)
        text(s, font_get(13), x, s->h - 30, P.ok, g_update_msg);
    else
        text(s, font_get(13), x, s->h - 30, P.text3,
             "插件会写入 A:/Infinity/System/Program/plugins 并登记注册表");
}

// ------------------------------------------------------------------ launcher
static void (*const k_draws[])(Window *) = {files_draw,   terminal_draw, settings_draw, editor_draw,
                                            monitor_draw, calc_draw,     about_draw,    store_draw};
static const i32 k_sizes[][2] = {{760, 520}, {720, 460}, {820, 850}, {700, 520},
                                 {560, 420}, {330, 470}, {540, 470}, {640, 520}};

int shell_launch(int app) { return 0; }

void shell_launch_app(int app)
{
    if (app < 0 || app >= g_app_count)
        return;
    wm_open(app, app_name(app), k_sizes[app][0], k_sizes[app][1], k_draws[app]);
}

void shell_request_reboot(bool restart)
{
    ata_flush();
    if (restart)
    {
        for (int i = 0; i < 60; i++)
            sleep_ms(20);
        outb(0xCF9, 0x06);
        sleep_ms(50);
        outb(0x64, 0xFE);
    }
    else
    {
        for (int i = 0; i < 60; i++)
            sleep_ms(20);
        // ACPI shutdown through the common PM1a control port
        outw(0x604, 0x2000);
        outw(0xB004, 0x2000);
        for (;;)
            cpu_hlt();
    }
}
