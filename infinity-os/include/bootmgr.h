#pragma once

#include "kernel.h"

// Returns 0 for a normal start, 1 for safe mode. Never returns when the user
// asks for a reboot or a power off.
int bootmgr_run(void);
