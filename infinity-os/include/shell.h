#pragma once

#include "wm.h"

int shell_launch(int app);
void shell_launch_app(int app);
void shell_frame(Surface *back);
bool shell_chrome_click(void);
void shell_toast(const char *msg);
void shell_tick(double dt);
void shell_request_reboot(bool to_firmware);

extern int g_app_count;
const char *app_name(int id);
const char *app_glyph(int id);
