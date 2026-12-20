#include "setup.h"
#include "oauth.h"
#include "kernel.h"
#include "sys.h"
#include "ui.h"
#include "theme.h"
#include "fs.h"
#include "disk.h"
#include "payload.h"
#include "shell.h"
#include "wm.h"

extern bool g_click_pending;
extern i32 g_key_pending;
extern i32 g_enter_count;
extern char g_text_pending[32];
extern i32 wm_mouse_x, wm_mouse_y;
extern bool wm_mouse_down;

static SetupState g_state;
static int g_step;
static DiskInfo g_disk;
static double g_progress;
static int g_task;
static char g_status[96];
static double g_hold;

static char g_username[32];
static char g_pass[40];
static char g_pass2[40];
static char g_hash[24];
static char g_typed[40];
static char g_recovery[4][28];
static int g_region;
static bool g_use24h = true;
static bool g_encrypt;
static u32 g_part_gb = 16;
static bool g_comp[4] = {true, true, true, true};
static int g_net;
static bool g_drv = true;
static char g_error[96];

static const char *k_regions[] = {"中国", "United States", "日本", "Deutschland",
                                  "United Kingdom", "France", "한국", "Singapore",
                                  "Canada", "Brasil", "Australia", "Other"};

static void make_hash(const char *user, const char *pass)
{
    char buf[80];
    snprintf(buf, sizeof buf, "%s|%s", user, pass);
    u32 h = 2166136261u;
    for (const char *p = buf; *p; p++)
    {
        h ^= (u8)*p;
        h *= 16777619u;
    }
    snprintf(g_hash, sizeof g_hash, "%08x", h);
}

static void gen_recovery(void)
{
    static const char *alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (int r = 0; r < 4; r++)
    {
        u64 seed = rdtsc() ^ ((u64)r << 40) ^ (u64)(g_username[0] + 1) * 2654435761u;
        int k = 0;
        for (int i = 0; i < 23 && k < 27; i++)
        {
            seed = seed * 6364136223846793005ull + 1442695040888963407ull;
            g_recovery[r][k++] = alpha[(seed >> 33) % 32];
            if (i == 3 || i == 8 || i == 15)
                g_recovery[r][k++] = '-';
        }
        g_recovery[r][k] = 0;
    }
}

static void save_config(void)
{
    char buf[512];
    snprintf(buf, sizeof buf, "installed=1\nuser=%s\nhash=%s\nregion=%d\ntheme=%d\nh24=%d\nenc=%d\n",
             g_username, g_hash, g_region, g_theme_index, g_use24h ? 1 : 0, g_encrypt ? 1 : 0);
    FsNode *sys = fs_resolve("/System");
    if (!sys)
        sys = fs_create(fs_root(), "System", true);
    FsNode *f = fs_lookup(sys, "config.ini");
    if (!f)
        f = fs_create(sys, "config.ini", false);
    if (f)
        fs_write(f, buf, (u32)strlen(buf));
}

static void load_config(void)
{
    FsNode *f = fs_resolve("/System/config.ini");
    if (!f || !f->data)
        return;
    const char *p = f->data;
    while (*p)
    {
        const char *e = p;
        while (*e && *e != '\n')
            e++;
        char line[160];
        usize n = MIN((usize)(e - p), sizeof line - 1);
        memcpy(line, p, n);
        line[n] = 0;
        if (str_starts(line, "user="))
            strncpy(g_username, line + 5, sizeof g_username - 1);
        else if (str_starts(line, "hash="))
            strncpy(g_hash, line + 5, sizeof g_hash - 1);
        else if (str_starts(line, "region="))
            g_region = atoi(line + 7);
        else if (str_starts(line, "theme="))
            theme_apply(atoi(line + 6));
        else if (str_starts(line, "h24="))
            g_use24h = atoi(line + 4) != 0;
        p = *e ? e + 1 : e;
    }
}

void setup_init(bool installed)
{
    bool has_config = false;
    if (installed)
        has_config = fs_resolve("/System/config.ini") != NULL;
    g_state = installed ? (has_config ? SS_LOGIN : SS_OOBE) : SS_SETUP_INTRO;
    g_step = 0;
    g_progress = 0;
    g_task = 0;
    g_hold = 0;
    g_status[0] = 0;
    g_error[0] = 0;
    g_typed[0] = 0;
    if (g_username[0] == 0)
        strcpy(g_username, "user");
    if (installed)
    {
        load_config();
        oauth_bind(g_username, g_hash);
        oauth_load();
    }
    disk_probe(&g_disk);
}

SetupState setup_state(void) { return g_state; }
const char *setup_user_name(void) { return g_username; }
int setup_region(void) { return g_region; }
bool setup_owns_screen(void) { return g_state != SS_DESKTOP; }

// ------------------------------------------------------------------- tasks
#define ESP_LBA 2048u
#define ESP_SECS 131072u // 64 MiB EFI system partition
#define IFS_LBA (ESP_LBA + ESP_SECS)

// trailing control characters are invisible in the masked fields, so compare
// the visible content only
static bool pass_differs(void)
{
    char a[40], b[40];
    int n1 = 0, n2 = 0;
    for (int i = 0; g_pass[i] && i < 39; i++)
        if (g_pass[i] >= ' ')
            a[n1++] = g_pass[i];
    for (int i = 0; g_pass2[i] && i < 39; i++)
        if (g_pass2[i] >= ' ')
            b[n2++] = g_pass2[i];
    a[n1] = 0;
    b[n2] = 0;
    return n1 != n2 || memcmp(a, b, (usize)n1) != 0;
}

static u32 install_ifs_sectors(void)
{
    u32 avail = g_disk.sectors > IFS_LBA + 2048 ? g_disk.sectors - IFS_LBA - 2048 : 0;
    u32 want = (u32)g_part_gb * 2097152u; // 2 MiB sectors per GiB
    return MIN(want, avail);
}

static bool install_task(int task)
{
    switch (task)
    {
    case 0:
        snprintf(g_status, sizeof g_status, "正在创建 GPT 分区表…");
        if (!g_disk.ok)
        {
            snprintf(g_error, sizeof g_error, "没有可用的磁盘");
            return false;
        }
        return disk_format_gpt_uefi(ESP_LBA, ESP_SECS, IFS_LBA, install_ifs_sectors()) == 0;
    case 1:
        snprintf(g_status, sizeof g_status, "正在格式化 A: 分区（IFS）…");
        return ifs_format(IFS_LBA, install_ifs_sectors()) == 0;
    case 2:
        snprintf(g_status, sizeof g_status, "正在写入系统启动文件…");
        {
            u32 en = 0, kn = 0, pn = 0;
            void *efi = payload_find("efi", &en);
            void *k = payload_find("kern", &kn);
            void *p = payload_find("payload", &pn);
            if (!efi || !k)
            {
                snprintf(g_error, sizeof g_error, "安装资源缺失（efi/kernel）");
                return false;
            }
            if (!p)
            {
                u32 len = 0;
                p = (void *)payload_blob(&len);
                pn = len;
            }
            return fat16_install_uefi(ESP_LBA, ESP_SECS, efi, en, k, kn, p, pn) == 0;
        }
    case 3:
        snprintf(g_status, sizeof g_status, "正在写入系统文件…");
        return ifs_save_tree() == 0;
    case 4:
        snprintf(g_status, sizeof g_status, "安装完成");
        return true;
    default:
        return false;
    }
}

static void start_install(void)
{
    g_state = SS_SETUP_PROGRESS;
    g_task = 0;
    g_progress = 0;
    g_hold = 0;
}

// ------------------------------------------------------------------- drawing
static void panel_bg(Surface *b)
{
    for (int y = 0; y < b->h; y++)
    {
        u32 c = gfx_lerp(P.bg, P.bg2, (double)y / (double)b->h);
        gfx_fill(b, (Rect){0, y, b->w, 1}, c);
    }
}

static Surface *g_cache;
static int g_cache_theme = -1;

static Rect panel_blit(Surface *b)
{
    if (!g_cache || g_cache->w != b->w || g_cache->h != b->h)
    {
        if (g_cache)
            surface_free(g_cache);
        g_cache = surface_new(b->w, b->h);
        g_cache_theme = -1;
    }
    if (g_cache_theme != g_theme_index)
    {
        for (int y = 0; y < b->h; y++)
            gfx_fill(g_cache, (Rect){0, y, b->w, 1},
                     gfx_lerp(P.bg, P.bg2, (double)y / (double)b->h));
        Rect panel = {MAX(24, b->w - 940 - 120), 80, 940, b->h - 170};
        gfx_shadow(g_cache, panel, 20, 24, 14, 0x77000000u);
        gfx_round(g_cache, panel, 20, (P.layer & 0xFFFFFF) | 0xF6000000u);
        gfx_round_border(g_cache, panel, 20, 1, P.line_strong);
        g_cache_theme = g_theme_index;
    }
    gfx_blit(b, 0, 0, g_cache);
    Rect panel = {MAX(24, b->w - 940 - 120), 80, 940, b->h - 170};
    return panel;
}

static Rect frame_panel(Surface *b)
{
    Rect panel = {MAX(24, b->w - 940 - 120), 80, 940, b->h - 170};
    gfx_shadow(b, panel, 20, 34, 14, 0x77000000u);
    gfx_round(b, panel, 20, (P.layer & 0xFFFFFF) | 0xF6000000u);
    gfx_round_border(b, panel, 20, 1, P.line_strong);
    return panel;
}

static void frame_header(Surface *b, Rect panel, const char *title, const char *sub)
{
    Rect logo = {panel.x + 40, panel.y + 34, 52, 52};
    gfx_round(b, logo, 16, P.accent);
    text_center(b, font_get(19), logo, RGB(255, 255, 255), "\xE2\x88\x9E");
    text(b, font_get(19), panel.x + 106, panel.y + 38, P.text, title);
    if (sub)
        text(b, font_get(13), panel.x + 106, panel.y + 64, P.text3, sub);
    gfx_hline(b, panel.x + 40, panel.x + panel.w - 40, panel.y + 104, P.line);
}

static int footer_buttons(Surface *b, Rect panel, const char *back, const char *next, bool next_on)
{
    int result = 0;
    Rect nb = {panel.x + panel.w - 190, panel.y + panel.h - 72, 150, 46};
    if (ui_button(nb, next, next_on))
        result |= 1;
    if (back)
    {
        Rect bb = {panel.x + panel.w - 350, panel.y + panel.h - 72, 150, 46};
        if (ui_button(bb, back, false))
            result |= 2;
    }
    return result;
}

static void oobe_body(Surface *b, Rect panel)
{
    i32 x = panel.x + 50, y = panel.y + 130, w = panel.w - 100;
    switch (g_step)
    {
    case 0:
        text(b, font_get(15), x, y, P.text, "选择国家/地区");
        text(b, font_get(13), x, y + 24, P.text3, "用于时间、日期和区域格式");
        g_region = ui_choices(x, y + 56, w, k_regions, 12, g_region, 4);
        break;
    case 1:
        text(b, font_get(15), x, y, P.text, "时间格式");
        text(b, font_get(13), x, y + 24, P.text3, "系统时间来自主板实时时钟");
        {
            const char *opts[] = {"24 小时制", "12 小时制"};
            int sel = g_use24h ? 0 : 1;
            int ns = ui_choices(x, y + 56, 460, opts, 2, sel, 2);
            g_use24h = ns == 0;
            int hh, mm, ss, yy, mo, dd;
            rtc_read(&yy, &mo, &dd, &hh, &mm, &ss, NULL);
            char now[64];
            snprintf(now, sizeof now, "当前时间 %02d:%02d:%02d", hh, mm, ss);
            text(b, font_get(13), x, y + 120, P.text3, now);
        }
        break;
    case 2:
        text(b, font_get(15), x, y, P.text, "主题");
        text(b, font_get(13), x, y + 24, P.text3, "随时可以在设置里更换");
        {
            const char *names[16];
            int n = theme_count();
            for (int i = 0; i < n; i++)
                names[i] = theme_name(i);
            int sel = ui_choices(x, y + 56, w, names, n, g_theme_index, 4);
            if (sel != g_theme_index)
                theme_apply(sel);
        }
        break;
    case 3:
        text(b, font_get(15), x, y, P.text, "网络");
        text(b, font_get(13), x, y + 24, P.text3, "可以现在连接，也可以稍后在设置里连");
        {
            const char *opts[] = {"跳过（离线使用）", "连接网络"};
            int sel = ui_choices(x, y + 56, 528, opts, 2, g_net, 2);
            if (sel != g_net)
                g_net = sel;
            text(b, font_get(13), x, y + 120, P.text3,
                 g_net ? "将使用有线网络适配器连接。" : "离线模式下部分在线功能不可用。");
        }
        break;
    case 4:
        text(b, font_get(15), x, y, P.text, "组件");
        text(b, font_get(13), x, y + 24, P.text3, "组件已内置在安装介质中，无需下载");
        {
            int cy = y + 56;
            ui_toggle(x, cy, w, "文件资源管理器", "文件、文本编辑与应用安装", &g_comp[0]);
            ui_toggle(x, cy + 56, w, "终端与应用平台", "命令行、脚本与开发工具", &g_comp[1]);
            ui_toggle(x, cy + 112, w, "多媒体组件", "图片查看与播放器", &g_comp[2]);
            ui_toggle(x, cy + 168, w, "通用驱动包", "ATAPI / PS2 / VBE 兜底驱动", &g_comp[3]);
        }
        break;
    case 5:
        text(b, font_get(15), x, y, P.text, "驱动程序与加密");
        text(b, font_get(13), x, y + 24, P.text3, "系统自带兜底驱动，不会因缺驱动无法启动");
        {
            int cy = y + 56;
            ui_toggle(x, cy, w, "安装内置驱动包", "存储、输入、显示三类基础驱动", &g_drv);
            ui_toggle(x, cy + 56, w, "启用磁盘加密", "恢复密钥只显示一次，请自行保存", &g_encrypt);
        }
        break;
    case 6:
        text(b, font_get(15), x, y, P.text, "创建账户");
        text(b, font_get(13), x, y + 24, P.text3, "这是本机的管理员账户");
        text(b, font_get(13), x + 2, y + 60, P.text3, "用户名");
        ui_textfield_ex((Rect){x, y + 80, 420, 44}, g_username, sizeof g_username, false, "user", 1001);
        text(b, font_get(13), x + 2, y + 136, P.text3, "密码");
        ui_textfield_ex((Rect){x, y + 156, 420, 44}, g_pass, sizeof g_pass, true, "至少 4 个字符", 1002);
        text(b, font_get(13), x + 2, y + 212, P.text3, "确认密码");
        ui_textfield_ex((Rect){x, y + 232, 420, 44}, g_pass2, sizeof g_pass2, true, "再输入一次", 1003);
        if (g_error[0])
            text(b, font_get(13), x, y + 292, P.bad, g_error);
        if (g_key_pending == KEY_TAB)
        {
            i32 cur = ui_focused();
            ui_focus(cur == 1001 ? 1002 : cur == 1002 ? 1003 : 1001);
        }
        break;
    case 7:
        text(b, font_get(15), x, y, P.text, "确认并开始初始化");
        text(b, font_get(13), x, y + 24, P.text3, "以下设置会写入本机，稍后可在设置中更改");
        {
            const char *rows[7][2] = {
                {"账户", g_username},
                {"网络", g_net ? "连接" : "离线"},
                {"区域", "已选择"},
                {"驱动", g_drv ? "安装内置驱动包" : "稍后手动安装"},
                {"磁盘加密", g_encrypt ? "启用" : "关闭"},
                {"组件", "文件 / 终端 / 多媒体 / 驱动"},
                {"恢复密钥 1/4", g_recovery[0][0] ? g_recovery[0] : "生成中"},
            };
            int ry = y + 56;
            for (int i = 0; i < 7; i++)
            {
                Rect r = {x, ry, w, 40};
                if (i % 2 == 0)
                    gfx_round(b, r, 10, (P.layer2 & 0xFFFFFF) | 0x60000000u);
                text(b, font_get(13), r.x + 16, r.y + 12, P.text3, rows[i][0]);
                text_right(b, font_get(13), (Rect){r.x, r.y + 12, r.w - 16, 20}, P.text2, rows[i][1]);
                ry += 44;
            }
        }
        break;
    default:
        break;
    }
}

static void draw_login(Surface *b)
{
    i32 cx = MAX(320, b->w - 470);
    if (!g_dark)
        theme_apply(0);
    for (int y = 0; y < b->h; y++)
        gfx_fill(b, (Rect){0, y, b->w, 1}, gfx_lerp(P.bg, P.bg2, (double)y / (double)b->h));
    gfx_circle(b, cx, b->h / 2 - 120, 220, (P.accent & 0xFFFFFF) | 0x33000000u);

    int yy, mo, dd, hh, mm, ss;
    rtc_read(&yy, &mo, &dd, &hh, &mm, &ss, NULL);
    char clk[32];
    snprintf(clk, sizeof clk, "%02d:%02d", hh, mm);
    char dt[48];
    snprintf(dt, sizeof dt, "%04d-%02d-%02d", yy, mo, dd);
    text_center(b, font_get(27), (Rect){0, b->h / 2 - 190, b->w, 44}, P.text, clk);
    text_center(b, font_get(13), (Rect){0, b->h / 2 - 140, b->w, 20}, P.text3, dt);

    Rect avatar = {cx - 32, b->h / 2 - 92, 64, 64};
    gfx_round(b, avatar, 20, P.accent);
    text_center(b, font_get(19), avatar, RGB(255, 255, 255), g_username[0] ? g_username : "U");

    text_center(b, font_get(15), (Rect){0, b->h / 2 - 20, b->w, 20}, P.text, g_username);
    Rect field = {cx - 150, b->h / 2 + 16, 300, 44};
    if (ui_focused() < 2001)
        ui_focus(2001);
    ui_textfield_ex(field, g_typed, sizeof g_typed, true, "Infinity 账户密码", 2001);
    if (g_error[0])
        text_center(b, font_get(13), (Rect){0, b->h / 2 + 82, b->w, 20}, P.bad, g_error);
    Rect go = {cx - 90, b->h / 2 + 96, 180, 42};
    bool enter = (g_key_pending == KEY_ENTER || g_enter_count > 0);
    if (ui_button(go, "登录", true) || enter)
    {
        OAuthSession sess;
        if (oauth_sign_in(g_username, g_typed, &sess) == 0 && oauth_session_valid())
        {
            oauth_save();
            g_error[0] = 0;
            g_state = SS_DESKTOP;
            g_typed[0] = 0;
            shell_toast("欢迎回来");
        }
        else
        {
            snprintf(g_error, sizeof g_error, "%s", oauth_last_error());
            g_typed[0] = 0;
        }
    }
}

void setup_frame(Surface *b)
{
    ui_begin(b, wm_mouse_x, wm_mouse_y, wm_mouse_down, g_click_pending, g_key_pending,
             g_text_pending, 0, input_mods());

    if (g_state == SS_LOGIN)
    {
        draw_login(b);
        ui_end();
        return;
    }

    Rect panel = panel_blit(b);
    int action = 0;

    switch (g_state)
    {
    case SS_SETUP_INTRO:
        frame_header(b, panel, "Infinity 安装程序", "正在为你做准备。");
        ui_progress((Rect){panel.x + 60, panel.y + 220, panel.w - 120, 8}, g_progress);
        text_center(b, font_get(13), (Rect){panel.x, panel.y + 244, panel.w, 20}, P.text3, g_status);
        break;
    case SS_SETUP_DISK:
    {
        frame_header(b, panel, "选择安装位置", "安装到 A:，使用 GPT 分区表");
        i32 x = panel.x + 50, y = panel.y + 130, w = panel.w - 100;
        Rect card = {x, y, w, 150};
        ui_card(card);
        text(b, font_get(15), card.x + 22, card.y + 20, P.text,
             g_disk.ok ? "本地磁盘 0  (A:)" : "未检测到磁盘");
        char info[128];
        if (g_disk.ok)
            snprintf(info, sizeof info, "%u GB   ATA/ATAPI   GPT", g_disk.sectors / 2097152);
        else
            snprintf(info, sizeof info, "请在虚拟机里挂载一块至少 8 GB 的硬盘");
        text(b, font_get(13), card.x + 22, card.y + 48, P.text2, info);
        if (g_disk.ok)
        {
            u32 cap_gb = (u32)(g_disk.sectors / 2097152);
            if (cap_gb < 8)
                snprintf(info, sizeof info, "磁盘容量 %u GB，小于 8 GB 的最低要求", cap_gb);
            else
                snprintf(info, sizeof info, "分区大小 %u GB（可用 %u GB，最小 8 GB）", g_part_gb,
                         cap_gb);
        }
        else
            snprintf(info, sizeof info, "挂载磁盘后才能调整分区大小");
        text(b, font_get(13), card.x + 22, card.y + 74, P.text3, info);

        Rect minus = {card.x + card.w - 230, card.y + 84, 44, 40};
        Rect plus = {card.x + card.w - 90, card.y + 84, 44, 40};
        if (ui_button(minus, "-", false) && g_part_gb > 8)
            g_part_gb -= 4;
        if (ui_button(plus, "+", false) && g_disk.ok && g_part_gb + 4 <= g_disk.sectors / 2048)
            g_part_gb += 4;
        action = footer_buttons(b, panel, NULL, "下一步", g_disk.ok);
        break;
    }
    case SS_SETUP_CONFIRM:
    {
        frame_header(b, panel, "确认安装", "安装会清空 A: 上的数据，此操作不可撤销");
        i32 x = panel.x + 50, y = panel.y + 130, w = panel.w - 100;
        char size[32];
        snprintf(size, sizeof size, "%u GB", g_part_gb);
        const char *rows[][2] = {{"目标磁盘", "本地磁盘 0 (A:)"},
                                 {"分区表", "GPT"},
                                 {"分区大小", size},
                                 {"文件系统", "IFS"},
                                 {"引导方式", "Infinity loader"}};
        for (int i = 0; i < 5; i++)
        {
            Rect r = {x, y, w, 44};
            if (i % 2 == 0)
                gfx_round(b, r, 10, (P.layer2 & 0xFFFFFF) | 0x60000000u);
            text(b, font_get(13), r.x + 18, r.y + 14, P.text3, rows[i][0]);
            text_right(b, font_get(13), (Rect){r.x, r.y + 14, r.w - 18, 20}, P.text2, rows[i][1]);
            y += 48;
        }
        action = footer_buttons(b, panel, "返回", "开始安装", true);
        break;
    }
    case SS_SETUP_PROGRESS:
    {
        frame_header(b, panel, "正在安装 Infinity", "请保持虚拟机运行");
        ui_progress((Rect){panel.x + 60, panel.y + 230, panel.w - 120, 10}, g_progress);
        text(b, font_get(13), panel.x + 60, panel.y + 256, P.text2, g_status);
        if (g_error[0])
            text(b, font_get(13), panel.x + 60, panel.y + 284, P.bad, g_error);
        break;
    }
    case SS_SETUP_DONE:
        frame_header(b, panel, "安装完成", "重新启动后进入 Infinity 初始化");
        {
            Rect btn = {b->w / 2 - 90, panel.y + 230, 180, 46};
            if (ui_button(btn, "重新启动", true))
                shell_request_reboot(true);
        }
        break;
    case SS_OOBE:
    {
        char title[64];
        const char *names[] = {"区域", "时间", "外观", "网络", "组件", "驱动", "账户", "确认"};
        snprintf(title, sizeof title, "初始化  %d/8  %s", g_step + 1, names[g_step]);
        frame_header(b, panel, title, "完成后即可进入桌面");
        oobe_body(b, panel);
        action = footer_buttons(b, panel, g_step ? "上一步" : NULL,
                                g_step == 7 ? "开始初始化" : "下一步", true);
        break;
    }
    default:
        break;
    }

    ui_end();

    static u64 last_ms;
    u64 now_ms = millis();
    double dt = last_ms ? (double)(now_ms - last_ms) / 1000.0 : 0.016;
    last_ms = now_ms;
    if (dt > 0.25)
        dt = 0.25;

    if (g_state == SS_SETUP_INTRO)
    {
        g_progress += dt / 1.2;
        if (g_progress > 0.33)
            snprintf(g_status, sizeof g_status, "正在检查磁盘…");
        if (g_progress > 0.66)
            snprintf(g_status, sizeof g_status, "正在准备安装环境…");
        if (g_progress >= 1.0)
        {
            g_progress = 1.0;
            g_state = SS_SETUP_DISK;
        }
    }

    if (g_state == SS_SETUP_PROGRESS)
    {
        g_hold += dt;
        if (g_hold > 0.12)
        {
            g_hold = 0;
            if (install_task(g_task))
            {
                g_task++;
                g_progress = (double)g_task / 5.0;
                if (g_task >= 5)
                {
                    g_state = SS_SETUP_DONE;
                    g_progress = 1.0;
                }
            }
        }
    }

    if (g_key_pending == KEY_ENTER || g_enter_count > 0)
        action |= 1;

    if (action & 1)
    {
        if (g_state == SS_SETUP_DISK)
            g_state = SS_SETUP_CONFIRM;
        else if (g_state == SS_SETUP_CONFIRM)
            start_install();
        else if (g_state == SS_OOBE)
        {
            if (g_step < 6)
            {
                g_step++;
                if (g_step == 6)
                    ui_focus(1001);
            }
            else if (g_step == 6)
            {
                // validate on Enter regardless of which field has focus, so the
                // focus dance can never leave a stale error on screen
                g_error[0] = 0;
                klog("[acct] u=%d p=%d p2=%d eq=%d p0=%x p20=%x p2_0=%x p2_4=%x\n",
                     (int)strlen(g_username), (int)strlen(g_pass), (int)strlen(g_pass2),
                     strcmp(g_pass, g_pass2) == 0, g_pass[0], g_pass[4], g_pass2[0],
                     g_pass2[4]);
                if (!g_username[0])
                {
                    snprintf(g_error, sizeof g_error, "请输入用户名");
                    ui_focus(1001);
                }
                else if (strlen(g_pass) < 4)
                {
                    snprintf(g_error, sizeof g_error, "密码至少 4 个字符");
                    ui_focus(1002);
                }
                else if (!g_pass2[0])
                {
                    snprintf(g_error, sizeof g_error, "请再输入一次密码");
                    ui_focus(1003);
                }
                else if (pass_differs())
                {
                    snprintf(g_error, sizeof g_error, "两次输入的密码不一致");
                    ui_focus(1003);
                }
                else
                {
                    make_hash(g_username, g_pass);
                    oauth_bind(g_username, g_hash);
                    gen_recovery();
                    g_step = 7;
                    g_error[0] = 0;
                }
            }
            else
            {
                save_config();
                ifs_save_tree();
                g_state = SS_LOGIN;
                g_error[0] = 0;
                g_typed[0] = 0;
            }
        }
    }
    if (action & 2)
    {
        if (g_state == SS_SETUP_CONFIRM)
            g_state = SS_SETUP_DISK;
        else if (g_state == SS_OOBE && g_step > 0)
            g_step--;
    }
}
