#pragma once

#include "kernel.h"

typedef struct FsNode
{
    char name[64];
    bool dir;
    char *data;
    u32 size, cap;
    struct FsNode *parent, *child, *next;
} FsNode;

void fs_init(void);
void fs_reset(void);
FsNode *fs_root(void);
FsNode *fs_resolve(const char *path);
FsNode *fs_lookup(FsNode *dir, const char *name);
FsNode *fs_create(FsNode *dir, const char *name, bool is_dir);
bool fs_write(FsNode *f, const void *data, u32 len);
bool fs_append(FsNode *f, const char *text);
void fs_remove(FsNode *n);
int fs_count(FsNode *dir);
u32 fs_used(void);
void fs_path(FsNode *n, char *buf, int cap);
