#include "payload.h"
#include "ata.h"
#include "kernel.h"
#include "bootinfo.h"

#define MAX_ASSETS 24

typedef struct
{
    char name[24];
    u32 off, size;
} PayloadEntry;

static u8 *g_payload;
static u32 g_payload_len;
static PayloadEntry g_entries[MAX_ASSETS];
static int g_count;

int payload_init(void)
{
    BootInfo *bi = boot_info();
    g_payload_len = bi->payload_len;
    if (!bi->payload_lba || g_payload_len < 12)
    {
        klog("[payload] no payload advertised\n");
        return 0;
    }
    // sector-aligned so the disk read cannot spill into the next heap block
    if (bi->payload_mem)
    {
        g_payload = (u8 *)(usize)bi->payload_mem;
        g_count = 0;
        if (memcmp(g_payload, "IPAY", 4) != 0)
        {
            klog("[payload] bad magic in memory");
            return 0;
        }
        u32 n = *(u32 *)(g_payload + 8);
        if (n > MAX_ASSETS)
            n = MAX_ASSETS;
        g_count = (int)n;
        for (u32 i = 0; i < n; i++)
            memcpy(&g_entries[i], g_payload + 12 + i * 32, 32);
        klog("[payload] %d assets from loader memory", g_count);
        return g_count;
    }
    g_payload = kmalloc((g_payload_len + 4095u) & ~4095u);
    if (!g_payload)
        return 0;

    int rc = -1;
    if (bi->boot_drive == 0x80 && ata_present())
        rc = ata_read(bi->payload_lba, (g_payload_len + 511) / 512, g_payload);
    if (rc < 0 && atapi_present())
        rc = atapi_read(bi->payload_lba, (g_payload_len + 2047) / 2048, g_payload);
    if (rc < 0 && ata_present())
        rc = ata_read(bi->payload_lba, (g_payload_len + 511) / 512, g_payload);
    if (rc < 0)
    {
        klog("[payload] read failed\n");
        return 0;
    }
    if (memcmp(g_payload, "IPAY", 4) != 0)
    {
        klog("[payload] bad magic\n");
        return 0;
    }
    u32 count = *(u32 *)(g_payload + 8);
    if (count > MAX_ASSETS)
        count = MAX_ASSETS;
    g_count = (int)count;
    for (u32 i = 0; i < count; i++)
        memcpy(&g_entries[i], g_payload + 12 + i * 32, 32);
    klog("[payload] %d assets, %lu bytes\n", g_count, (u64)g_payload_len);
    return g_count;
}

void *payload_find(const char *name, u32 *size)
{
    for (int i = 0; i < g_count; i++)
    {
        if (strcmp(g_entries[i].name, name) == 0)
        {
            if (size)
                *size = g_entries[i].size;
            return g_payload + g_entries[i].off;
        }
    }
    return NULL;
}

const void *payload_blob(u32 *len)
{
    if (len)
        *len = g_payload_len;
    return g_payload;
}
