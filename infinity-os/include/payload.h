#pragma once

#include "kernel.h"

int payload_init(void);
void *payload_find(const char *name, u32 *size);
const void *payload_blob(u32 *len);
