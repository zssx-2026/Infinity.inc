#pragma once

#include "gfx.h"

typedef enum
{
    SS_SETUP_INTRO = 0,
    SS_SETUP_DISK,
    SS_SETUP_CONFIRM,
    SS_SETUP_PROGRESS,
    SS_SETUP_DONE,
    SS_OOBE,
    SS_LOGIN,
    SS_DESKTOP,
} SetupState;

void setup_init(bool installed);
SetupState setup_state(void);
void setup_frame(Surface *back);
void setup_click(void);
void setup_key(i32 key, const char *text);
bool setup_owns_screen(void);
void setup_mark_installed(void);
const char *setup_user_name(void);
int setup_region(void);
void setup_set_login_result(void);
