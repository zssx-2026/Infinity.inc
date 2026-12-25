#pragma once

#include "kernel.h"

// Machine registry: every key is a small file under
// A:/Infinity/System/Program/registry so the tree stays inspectable with the
// file manager and survives reinstalls of individual apps.
#define REG_ROOT "/Infinity/System/Program/registry"

bool reg_put(const char *key, const char *value);
bool reg_get(const char *key, char *buf, usize cap);
bool reg_del(const char *key);
int reg_count(void);
int reg_list(char *buf, usize cap, int max_items);
