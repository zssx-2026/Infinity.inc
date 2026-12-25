#pragma once

#include "kernel.h"

#define BOOT_MAGIC 0x494E4649u

typedef struct
{
    u64 addr;
    u64 len;
    u32 type;
    u32 ext;
} __attribute__((packed)) E820Entry;

typedef struct
{
    u32 magic;
    u32 fb_addr;
    u32 fb_width;
    u32 fb_height;
    u32 fb_pitch;
    u32 fb_bpp;
    u32 boot_drive;
    u32 mem_kb;
    u8 pad[0x140 - 32];
    u16 e820_count;
    u16 pad2;
    u32 e820_addr;
    u32 payload_lba;
    u32 payload_len;
    u32 payload_mem; // set by the UEFI loader: payload already in memory
    u32 heap_floor;  // set by the UEFI loader: do not put the heap below this
    u64 acpi_rsdp;   // UEFI loader: ACPI RSDP from the config table, 0 if none
    u32 mmio_max_mib; // identity-mapped MMIO ceiling in MiB (0 = unknown)
    u32 rsvd2;
} __attribute__((packed)) BootInfo;

BootInfo *boot_info(void);
