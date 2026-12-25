#include "selftest.h"
#include "kernel.h"
#include "disk.h"
#include "fs.h"
#include "program.h"
#include "reg.h"
#include "gfx.h"
#include "font.h"
#include "theme.h"
#include "sys.h"
#include "crypto.h"

extern Surface *g_back;

static char g_report[8][96];
static int g_lines;

static void line(const char *fmt, ...)
{
    if (g_lines >= 8)
        return;
    char buf[96];
    __builtin_va_list ap;
    __builtin_va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    __builtin_va_end(ap);
    klog("[check] %s\n", buf);
    strncpy(g_report[g_lines], buf, sizeof g_report[0] - 1);
    g_report[g_lines][sizeof g_report[0] - 1] = 0;
    g_lines++;
}

void selftest_run(void)
{
    g_lines = 0;
    DiskInfo di;
    disk_probe(&di);
    line("磁盘 %u 扇区  GPT=%s  IFS=%s", di.sectors, di.has_gpt ? "是" : "否",
         di.has_ifs ? "是" : "否");
    FsNode *root = fs_root();
    line("系统分区文件 %d 个，占用 %u KB", root ? fs_count(root) : 0, fs_used() / 1024);
    line("组件 %d 个，插件 %d 个，注册表 %d 项", program_components(),
         program_installed_plugins(), reg_count());

    char msg[96];
    program_check_update(msg, sizeof msg);
    line("更新检查：%s", msg);

    if (store_install("clock.tool"))
    {
        char v[32];
        bool ok = reg_get("System/Store/clock.tool", v, sizeof v);
        line("插件安装测试：clock.tool 已登记（%s）", ok ? v : "注册表未写入");
    }
    else
        line("插件安装测试：失败");

    {
        // known-answer tests: SHA-256("abc"), and a ChaCha20 round trip
        static const u8 want[32] = {0xba, 0x78, 0x16, 0xbf, 0x8f, 0x01, 0xcf, 0xea,
                                    0x41, 0x41, 0x40, 0xde, 0x5d, 0xae, 0x22, 0x23,
                                    0xb0, 0x03, 0x61, 0xa3, 0x96, 0x17, 0x7a, 0x9c,
                                    0xb4, 0x10, 0xff, 0x61, 0xf2, 0x00, 0x15, 0xad};
        u8 got[32];
        sha256("abc", 3, got);
        bool sha_ok = memcmp(got, want, 32) == 0;
        line("SHA-256 已知向量：%s", sha_ok ? "通过" : "失败");

        u8 salt[CRYPTO_SALT];
        for (int i = 0; i < CRYPTO_SALT; i++)
            salt[i] = (u8)(i * 7 + 1);
        u8 key[32];
        crypto_derive_key("pass1234", salt, key);
        const char *plain = "infinity disk key material";
        u8 sealed[32], opened[32];
        u8 nonce[CRYPTO_NONCE] = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12};
        crypto_seal(key, nonce, plain, 26, sealed);
        crypto_open(key, nonce, sealed, 26, opened);
        bool rt_ok = memcmp(opened, plain, 26) == 0;
        bool differs = memcmp(sealed, plain, 26) != 0;
        line("ChaCha20 封装/解封：%s", (rt_ok && differs) ? "通过" : "失败");
    }
    reg_put("System/SelfTest/LastRun", program_version());
    line("注册表写入测试：%s", reg_count() > 0 ? "通过" : "失败");
    line("自检完成，版本 %s", program_version());

    if (!g_back)
        return;
    Surface *s = g_back;
    for (i32 y = 0; y < s->h; y++)
        gfx_fill(s, (Rect){0, y, s->w, 1}, gfx_lerp(P.bg, P.bg2, (double)y / (double)s->h));
    i32 pw = MIN(620, s->w - 80);
    Rect panel = {(s->w - pw) / 2, (s->h - 300) / 2, pw, 300};
    gfx_round(s, panel, 18, (P.layer & 0xFFFFFF) | 0xD8000000u);
    text(s, font_get(19), panel.x + 28, panel.y + 24, P.text, "系统自检");
    text(s, font_get(13), panel.x + 28, panel.y + 52, P.text3,
         "由 Infinity Boot Manager 启动，结果同时写入串口日志");
    i32 y = panel.y + 84;
    for (int i = 0; i < g_lines; i++)
    {
        text(s, font_get(13), panel.x + 28, y, P.text2, g_report[i]);
        y += 24;
    }
    fb_present(s, (Rect){0, 0, s->w, s->h});
    sleep_ms(2500);
}
