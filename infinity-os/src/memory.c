#include "bootinfo.h"
#include "kernel.h"
#define NL "\n"

extern u8 kernel_end[];

static u64 g_heap_base, g_heap_cur, g_heap_limit;
static u64 g_ram_total;

typedef struct Block
{
    u64 size; // payload size, low bit = used
    struct Block *next;
    struct Block *prev;
} Block;

static Block *g_free_list;

void mm_init(void)
{
    // Heap starts right after the kernel image and grows upward through
    // identity-mapped low memory (the boot page tables map the first 4 GiB).
    g_heap_base = ALIGN_UP((u64)(usize)kernel_end, 4096) + 0x100000;
    u32 floor = boot_info()->heap_floor;
    if (floor && g_heap_base < (u64)floor)
        g_heap_base = ALIGN_UP((u64)floor, 4096);
    g_heap_cur = g_heap_base;
    g_heap_limit = g_heap_base + (u64)384 * 1024 * 1024;
    g_ram_total = g_heap_limit - g_heap_base;
    g_free_list = NULL;
    klog("[mm] heap %p..%p\n", (void *)g_heap_base, (void *)g_heap_limit);
}

u64 mm_total_bytes(void) { return g_ram_total; }

u64 mm_used_bytes(void)
{
    u64 used = 0;
    for (Block *b = g_free_list; b; b = b->next)
        if (b->size & 1)
            used += b->size & ~1ULL;
    return used;
}

void *kmalloc(usize n)
{
    n = ALIGN_UP(n ? n : 1, 16);
    for (Block *b = g_free_list; b; b = b->next)
    {
        if ((u64)b < g_heap_base || (u64)b >= g_heap_limit)
        {
            klog("[mm] corrupt free list entry %p while requesting %lu\n", (void *)b, (u64)n);
            return NULL;
        }
        if (!(b->size & 1) && (b->size & ~1ULL) >= n)
        {
            u64 avail = b->size & ~1ULL;
            if (avail >= n + sizeof(Block) + 32)
            {
                Block *nb = (Block *)((u8 *)b + sizeof(Block) + n);
                nb->size = avail - n - sizeof(Block);
                nb->prev = b;
                nb->next = b->next;
                if (nb->next)
                    nb->next->prev = nb;
                b->next = nb;
                b->size = n | 1;
            }
            else
                b->size |= 1;
            return (u8 *)b + sizeof(Block);
        }
    }
    // carve a fresh block from the bump region
    u64 sz = n + sizeof(Block);
    if (g_heap_cur + sz + n > g_heap_limit)
    {
        klog("[mm] out of memory (%lu bytes requested)\n", (u64)n);
        return NULL;
    }
    Block *b = (Block *)g_heap_cur;
    g_heap_cur += sz;
    b->size = n | 1;
    b->prev = NULL;
    b->next = g_free_list;
    if (g_free_list)
        g_free_list->prev = b;
    g_free_list = b;
    return (u8 *)b + sizeof(Block);
}

void *kzalloc(usize n)
{
    void *p = kmalloc(n);
    if (p)
        memset(p, 0, n);
    return p;
}

void kfree(void *p)
{
    if (!p)
        return;
    Block *b = (Block *)((u8 *)p - sizeof(Block));
    b->size &= ~1ULL;
    Block *nb = b->next;
    if (nb && !(nb->size & 1) && (u8 *)b + sizeof(Block) + (b->size & ~1ULL) == (u8 *)nb)
    {
        b->size += sizeof(Block) + nb->size;
        b->next = nb->next;
        if (nb->next)
            nb->next->prev = b;
    }
    Block *pb = b->prev;
    if (pb && !(pb->size & 1) && (u8 *)pb + sizeof(Block) + (pb->size & ~1ULL) == (u8 *)b)
    {
        pb->size += sizeof(Block) + b->size;
        pb->next = b->next;
        if (b->next)
            b->next->prev = pb;
    }
}
