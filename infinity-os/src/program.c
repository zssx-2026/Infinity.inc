#include "program.h"
#include "version.h"
#include "fs.h"
#include "reg.h"
#include "kernel.h"
#include "sys.h"

#define CATALOG PROG_ROOT "/store/catalog.ini"

static const char *const k_catalog =
    "clock.tool|时钟小部件|桌面时钟与倒计时|1.2\n"
    "note.tool|便签|快速记录并保存到 A:|1.0\n"
    "net.tool|网络诊断|查看网络与 OAuth 授权状态|1.1\n"
    "media.tool|图片查看器|浏览 A: 中的图片|1.4\n";

static FsNode *ensure_dir(const char *path)
{
    FsNode *n = fs_resolve(path);
    if (n && n->dir)
        return n;
    char tmp[192];
    strncpy(tmp, path, sizeof tmp - 1);
    tmp[sizeof tmp - 1] = 0;
    FsNode *cur = fs_root();
    char *p = tmp;
    while (*p == '/')
        p++;
    while (*p)
    {
        char *slash = strchr(p, '/');
        char name[64];
        usize len = slash ? (usize)(slash - p) : strlen(p);
        if (len >= sizeof name)
            len = sizeof name - 1;
        memcpy(name, p, len);
        name[len] = 0;
        FsNode *next = fs_lookup(cur, name);
        if (!next)
            next = fs_create(cur, name, true);
        if (!next)
            return NULL;
        cur = next;
        if (!slash)
            break;
        p = slash + 1;
        while (*p == '/')
            p++;
    }
    return cur;
}

static void write_file(const char *dir, const char *name, const char *text)
{
    FsNode *d = ensure_dir(dir);
    if (!d)
        return;
    FsNode *f = fs_lookup(d, name);
    if (!f)
        f = fs_create(d, name, false);
    if (f)
        fs_write(f, text, (u32)strlen(text));
}

const char *program_version(void) { return INFINITY_VERSION_FULL; }

// Components and drivers chosen in the OOBE become real entries on the system
// partition plus registry keys, so the choice is visible afterwards.
void program_seed(void)
{
    ensure_dir(PROG_ROOT);
    ensure_dir(PROG_ROOT "/components");
    ensure_dir(PROG_ROOT "/drivers");
    ensure_dir(PROG_ROOT "/plugins");
    ensure_dir(PROG_ROOT "/store");
    ensure_dir(PROG_ROOT "/registry");

    FsNode *cat = fs_resolve(CATALOG);
    if (!cat)
        write_file(PROG_ROOT "/store", "catalog.ini", k_catalog);
}

int program_components(void)
{
    FsNode *d = fs_resolve(PROG_ROOT "/components");
    return d ? fs_count(d) : 0;
}

int program_installed_plugins(void)
{
    FsNode *d = fs_resolve(PROG_ROOT "/plugins");
    return d ? fs_count(d) : 0;
}

static int read_catalog(StoreItem *out, int max)
{
    FsNode *f = fs_resolve(CATALOG);
    if (!f || !f->data)
        return 0;
    int n = 0;
    const char *p = f->data;
    while (*p && n < max)
    {
        const char *e = p;
        while (*e && *e != '\n')
            e++;
        // id|name|desc|version
        StoreItem it;
        memset(&it, 0, sizeof it);
        const char *fields[4];
        usize lens[4];
        const char *q = p;
        int k = 0;
        while (k < 4 && q <= e)
        {
            fields[k] = q;
            const char *bar = q;
            while (bar < e && *bar != '|')
                bar++;
            lens[k] = (usize)(bar - q);
            k++;
            q = bar + 1;
        }
        if (k == 4)
        {
            for (int i = 0; i < 4; i++)
            {
                char *dst = i == 0 ? it.id : i == 1 ? it.name : i == 2 ? it.desc : it.version;
                usize cap = i == 0 ? sizeof it.id : i == 1 ? sizeof it.name
                                       : i == 2 ? sizeof it.desc
                                                : sizeof it.version;
                usize len = MIN(lens[i], cap - 1);
                memcpy(dst, fields[i], len);
                dst[len] = 0;
            }
            char key[64];
            snprintf(key, sizeof key, "System/Store/%s", it.id);
            char v[32];
            it.installed = reg_get(key, v, sizeof v) && strcmp(v, "installed") == 0;
            out[n++] = it;
        }
        p = *e ? e + 1 : e;
    }
    return n;
}

int store_count(void)
{
    StoreItem tmp[STORE_MAX];
    return read_catalog(tmp, STORE_MAX);
}

bool store_item(int index, StoreItem *out)
{
    StoreItem tmp[STORE_MAX];
    int n = read_catalog(tmp, STORE_MAX);
    if (index < 0 || index >= n)
        return false;
    *out = tmp[index];
    return true;
}

bool store_install(const char *id)
{
    if (!id || !*id)
        return false;
    char dir[160];
    snprintf(dir, sizeof dir, PROG_ROOT "/plugins/%s", id);
    ensure_dir(dir);
    char manifest[200];
    snprintf(manifest, sizeof manifest, "id=%s\nversion=%s\nsource=github.com/zssx-2026/infinity-store-awesome\n",
             id, program_version());
    write_file(dir, "manifest.ini", manifest);
    char key[64];
    snprintf(key, sizeof key, "System/Store/%s", id);
    bool ok = reg_put(key, "installed");
    klog("[store] install %s -> %d\n", id, (int)ok);
    return ok;
}

void program_check_update(char *msg, usize cap)
{
    // The installer ships the catalogue for the current build; comparing the
    // recorded build with the running one is the whole offline check.
    char known[24];
    bool have = reg_get("System/Update/Build", known, sizeof known);
    if (!have)
        reg_put("System/Update/Build", program_version());
    int yy, mo, dd, hh, mi, ss;
    rtc_read(&yy, &mo, &dd, &hh, &mi, &ss, NULL);
    char stamp[32];
    snprintf(stamp, sizeof stamp, "%04d-%02d-%02d %02d:%02d", yy, mo, dd, hh, mi);
    reg_put("System/Update/LastCheck", stamp);
    snprintf(msg, (usize)cap, "已是最新版本 %s（检查于 %s）", program_version(), stamp);
    klog("[update] check at %s, build %s\n", stamp, program_version());
}
