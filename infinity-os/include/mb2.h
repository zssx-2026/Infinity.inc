// Infinity OS - multiboot2 structures (subset)
#pragma once

#include "kernel.h"

#define MB2_BOOTLOADER_MAGIC 0x36d76289

struct mb2_tag
{
    u32 type;
    u32 size;
};

struct mb2_info
{
    u32 total_size;
    u32 reserved;
    struct mb2_tag tags[];
};

#define MB2_TAG_END         0
#define MB2_TAG_CMDLINE     1
#define MB2_TAG_BOOTLOADER  2
#define MB2_TAG_BASIC_MEM   4
#define MB2_TAG_MMAP        6
#define MB2_TAG_FRAMEBUFFER 8
#define MB2_TAG_ACPI_OLD    14
#define MB2_TAG_ACPI_NEW    15

struct mb2_tag_framebuffer
{
    u32 type;
    u32 size;
    u64 addr;
    u32 pitch;
    u32 width;
    u32 height;
    u8 bpp;
    u8 fb_type;
    u16 reserved;
};

struct mb2_tag_basic_mem
{
    u32 type;
    u32 size;
    u32 mem_lower;
    u32 mem_upper;
};

struct mb2_mmap_entry
{
    u64 addr;
    u64 len;
    u32 type;
    u32 zero;
};

struct mb2_tag_mmap
{
    u32 type;
    u32 size;
    u32 entry_size;
    u32 entry_version;
    struct mb2_mmap_entry entries[];
};

struct mb2_tag_acpi
{
    u32 type;
    u32 size;
    u64 rsdp;
};

struct mb2_tag_string
{
    u32 type;
    u32 size;
    char string[];
};

static inline struct mb2_tag *mb2_find(struct mb2_info *info, u32 type)
{
    if (!info)
        return NULL;
    u8 *p = (u8 *)info + 8;
    u8 *end = (u8 *)info + info->total_size;
    while (p + 8 <= end)
    {
        struct mb2_tag *t = (struct mb2_tag *)p;
        if (t->type == MB2_TAG_END)
            break;
        if (t->type == type)
            return t;
        p += ALIGN_UP(t->size, 8);
    }
    return NULL;
}
