#pragma once

#include "gfx.h"

typedef struct
{
    u32 bg, bg2, layer, layer2, layer3, line, line_strong;
    u32 text, text2, text3;
    u32 accent, accent_hover, accent_soft, accent_border;
    u32 ok, warn, bad;
    const char *name;
} Palette;

extern Palette P;
extern int g_theme_index;
extern bool g_dark;

void theme_init(void);
void theme_apply(int index);
int theme_count(void);
const char *theme_name(int index);
u32 accent_color(int index);
void theme_cycle(void);
