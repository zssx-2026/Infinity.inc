#pragma once

#include "kernel.h"

int ata_init(void);
bool ata_present(void);
bool atapi_present(void);
u32 ata_capacity(void);
const char *ata_kind(void);

// 512-byte sectors
int ata_read(u32 lba, u32 count, void *buf);
int ata_write(u32 lba, u32 count, const void *buf);
void ata_flush(void);

// 2048-byte sectors (optical media)
int atapi_read(u32 lba, u32 count, void *buf);
