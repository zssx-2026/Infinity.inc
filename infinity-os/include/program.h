#pragma once

#include "kernel.h"

// Application platform: component packages, the plugin store catalogue kept on
// the system partition, and the update check that reads it.
#define PROG_ROOT "/Infinity/System/Program"

#define STORE_MAX 8

typedef struct
{
    char id[32];
    char name[48];
    char desc[80];
    char version[16];
    bool installed;
} StoreItem;

void program_seed(void);
int program_components(void);
int store_count(void);
bool store_item(int index, StoreItem *out);
bool store_install(const char *id);
int program_installed_plugins(void);
const char *program_version(void);
void program_check_update(char *msg, usize cap);
