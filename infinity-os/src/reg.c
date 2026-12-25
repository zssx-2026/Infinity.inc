#include "reg.h"
#include "fs.h"
#include "kernel.h"

static FsNode *ensure_dir(const char *path)
{
    FsNode *n = fs_resolve(path);
    if (n && n->dir)
        return n;
    // create every missing component of the path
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

// Keys use '/' separators in the API and '.' in the file name, so a key never
// needs directory creation per level and stays one file per value.
static void key_file_name(const char *key, char *out, usize cap)
{
    usize k = 0;
    for (const char *p = key; *p && k + 1 < cap; p++)
    {
        char c = *p;
        if (c == '/' || c == '\\' || c == ':')
            c = '.';
        out[k++] = c;
    }
    out[k] = 0;
}

bool reg_put(const char *key, const char *value)
{
    if (!key || !*key)
        return false;
    FsNode *dir = ensure_dir(REG_ROOT);
    if (!dir)
        return false;
    char name[96];
    key_file_name(key, name, sizeof name);
    FsNode *f = fs_lookup(dir, name);
    if (!f)
        f = fs_create(dir, name, false);
    if (!f)
    {
        // room for new keys is finite; drop the oldest entry and retry once
        if (dir->child)
            fs_remove(dir->child);
        f = fs_create(dir, name, false);
        if (!f)
            return false;
    }
    return fs_write(f, value ? value : "", (u32)strlen(value ? value : ""));
}

bool reg_get(const char *key, char *buf, usize cap)
{
    FsNode *dir = fs_resolve(REG_ROOT);
    if (!dir || !buf || !cap)
        return false;
    char name[96];
    key_file_name(key, name, sizeof name);
    FsNode *f = fs_lookup(dir, name);
    if (!f || !f->data)
        return false;
    usize n = MIN((usize)f->size, cap - 1);
    memcpy(buf, f->data, n);
    buf[n] = 0;
    return true;
}

bool reg_del(const char *key)
{
    FsNode *dir = fs_resolve(REG_ROOT);
    if (!dir)
        return false;
    char name[96];
    key_file_name(key, name, sizeof name);
    FsNode *f = fs_lookup(dir, name);
    if (!f)
        return false;
    fs_remove(f);
    return true;
}

int reg_count(void)
{
    FsNode *dir = fs_resolve(REG_ROOT);
    return dir ? fs_count(dir) : 0;
}

int reg_list(char *buf, usize cap, int max_items)
{
    if (!buf || !cap)
        return 0;
    buf[0] = 0;
    FsNode *dir = fs_resolve(REG_ROOT);
    if (!dir)
        return 0;
    usize used = 0;
    int n = 0;
    for (FsNode *c = dir->child; c && n < max_items; c = c->next)
    {
        usize len = strlen(c->name);
        if (used + len + 2 >= cap)
            break;
        memcpy(buf + used, c->name, len);
        used += len;
        buf[used++] = ',';
        buf[used] = 0;
        n++;
    }
    return n;
}
