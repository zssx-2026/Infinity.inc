#pragma once

#include "kernel.h"

// Polled NVMe driver: PCIe discovery through ACPI MCFG, admin queues,
// one I/O queue pair, 512-byte logical blocks.
int nvme_init(void);
bool nvme_present(void);
u32 nvme_capacity(void);
int nvme_read(u32 lba, u32 count, void *buf);
int nvme_write(u32 lba, u32 count, const void *buf);
void nvme_flush(void);
