#pragma once

#include "kernel.h"

#define DISK_PART_LBA 2048

typedef struct
{
    bool ok;
    u32 sectors;
    u32 part_start;
    u32 part_sectors;
    bool has_gpt;
    bool has_ifs;
    u32 fs_used_kb;
} DiskInfo;

// layout used by the installer
#define LOADER_STAGE2_LBA 64
#define LOADER_KERNEL_LBA 128
#define LOADER_PAYLOAD_LBA 512

int disk_probe(DiskInfo *out);
int disk_format_gpt(u32 part_start, u32 part_sectors);
int disk_format_gpt_uefi(u32 esp_lba, u32 esp_secs, u32 ifs_lba, u32 ifs_secs);
int fat16_install_uefi(u32 lba, u32 sectors, const void *efi, u32 efi_len, const void *kern,
                       u32 klen, const void *pay, u32 plen);

int ifs_format(u32 part_lba, u32 part_sectors);
int ifs_write_loader(const void *stage1, u32 stage1_len, const void *stage2, u32 stage2_len,
                     const void *kernel, u32 kernel_len);
int ifs_save_tree(void);
int ifs_mount(void);

// IFS v2 volume encryption: seal user data with the account password key.
bool ifs_encrypted(void);
bool ifs_encryption_ready(void);
bool ifs_arm(const char *password);
bool ifs_enable_encryption(const char *password);
bool ifs_set_recovery(const char *codes[4]);
bool ifs_arm_recovery(const char *code);
u32 ifs_used_kb(void);
