#include "fs.h"
#include "kernel.h"
#include "version.h"

static FsNode *g_root;
static u32 g_used;

static FsNode *node_new(const char *name, bool dir)
{
    FsNode *n = kzalloc(sizeof(FsNode));
    if (!n)
        return NULL;
    strncpy(n->name, name, sizeof n->name - 1);
    n->dir = dir;
    return n;
}

void fs_init(void)
{
    g_used = 0;
    g_root = node_new("/", true);
    FsNode *docs = fs_create(g_root, "Documents", true);
    FsNode *pics = fs_create(g_root, "Pictures", true);
    FsNode *sys = fs_create(g_root, "System", true);
    FsNode *progs = fs_create(sys, "Program", true);
    FsNode *reg = fs_create(progs, "registry", true);
    (void)reg;

    fs_create(docs, "welcome.txt", false);
    FsNode *wt = fs_lookup(docs, "welcome.txt");
    if (wt)
        fs_write(wt, "Welcome to Infinity.\n\n"
                     "This system was written from scratch: own boot loader, own\n"
                     "kernel, own window manager, own file system.\n",
                 116);

    FsNode *readme = fs_create(g_root, "README.md", false);
    if (readme)
        fs_write(readme, "# Infinity OS " INFINITY_VERSION_FULL "\n\nMinimal hardware, smooth motion,\n"
                         "a calm surface for your work.\n",
                 80);

    FsNode *notes = fs_create(docs, "notes.txt", false);
    if (notes)
        fs_write(notes, "todo:\n - write more drivers\n - polish the installer\n", 48);

    fs_create(pics, "wallpaper.inf", false);

    FsNode *about = fs_create(sys, "version", false);
    if (about)
        fs_write(about, INFINITY_VERSION_FULL "\n", (u32)strlen(INFINITY_VERSION_FULL "\n"));
}

void fs_reset(void)
{
    if (!g_root)
        return;
    while (g_root->child)
        fs_remove(g_root->child);
    g_used = 0;
}

FsNode *fs_root(void) { return g_root; }

FsNode *fs_lookup(FsNode *dir, const char *name)
{
    if (!dir)
        return NULL;
    for (FsNode *c = dir->child; c; c = c->next)
        if (strcasecmp(c->name, name) == 0)
            return c;
    return NULL;
}

FsNode *fs_resolve(const char *path)
{
    if (!path || !g_root)
        return NULL;
    if (path[0] == 0 || strcmp(path, "/") == 0)
        return g_root;
    FsNode *cur = g_root;
    char part[64];
    const char *p = path;
    while (*p)
    {
        while (*p == '/')
            p++;
        if (!*p)
            break;
        int n = 0;
        while (*p && *p != '/' && n < 63)
            part[n++] = *p++;
        part[n] = 0;
        if (strcmp(part, ".") == 0)
            continue;
        if (strcmp(part, "..") == 0)
        {
            if (cur->parent)
                cur = cur->parent;
            continue;
        }
        FsNode *c = fs_lookup(cur, part);
        if (!c)
            return NULL;
        cur = c;
    }
    return cur;
}

FsNode *fs_create(FsNode *dir, const char *name, bool is_dir)
{
    if (!dir || !dir->dir)
        return NULL;
    FsNode *n = node_new(name, is_dir);
    if (!n)
        return NULL;
    n->parent = dir;
    n->next = dir->child;
    dir->child = n;
    return n;
}

bool fs_write(FsNode *f, const void *data, u32 len)
{
    if (!f || f->dir)
        return false;
    if (f->cap < len + 1)
    {
        u32 ncap = len + 256;
        char *nd = kmalloc(ncap);
        if (!nd)
            return false;
        if (f->data)
        {
            memcpy(nd, f->data, f->size);
            g_used -= f->cap;
            kfree(f->data);
        }
        f->data = nd;
        f->cap = ncap;
        g_used += ncap;
    }
    memcpy(f->data, data, len);
    f->data[len] = 0;
    f->size = len;
    return true;
}

bool fs_append(FsNode *f, const char *text)
{
    if (!f || f->dir)
        return false;
    u32 len = (u32)strlen(text);
    if (f->cap < f->size + len + 1)
    {
        u32 ncap = f->size + len + 256;
        char *nd = kmalloc(ncap);
        if (!nd)
            return false;
        if (f->data)
        {
            memcpy(nd, f->data, f->size);
            g_used -= f->cap;
            kfree(f->data);
        }
        f->data = nd;
        f->cap = ncap;
        g_used += ncap;
    }
    memcpy(f->data + f->size, text, len);
    f->size += len;
    f->data[f->size] = 0;
    return true;
}

void fs_remove(FsNode *n)
{
    if (!n || !n->parent)
        return;
    for (FsNode **pp = &n->parent->child; *pp; pp = &(*pp)->next)
    {
        if (*pp == n)
        {
            *pp = n->next;
            break;
        }
    }
    FsNode *c = n->child;
    while (c)
    {
        FsNode *nx = c->next;
        fs_remove(c);
        c = nx;
    }
    if (n->data)
    {
        g_used -= n->cap;
        kfree(n->data);
    }
    kfree(n);
}

int fs_count(FsNode *dir)
{
    int n = 0;
    for (FsNode *c = dir->child; c; c = c->next)
        n++;
    return n;
}

u32 fs_used(void) { return g_used; }

void fs_path(FsNode *n, char *buf, int cap)
{
    if (!n || n == g_root)
    {
        strncpy(buf, "/", (usize)cap);
        return;
    }
    char tmp[256];
    tmp[0] = 0;
    FsNode *cur = n;
    while (cur && cur != g_root)
    {
        char seg[80];
        snprintf(seg, sizeof seg, "/%s", cur->name);
        char joined[256];
        snprintf(joined, sizeof joined, "%s%s", seg, tmp);
        strncpy(tmp, joined, sizeof tmp - 1);
        cur = cur->parent;
    }
    strncpy(buf, tmp[0] ? tmp : "/", (usize)cap);
}
