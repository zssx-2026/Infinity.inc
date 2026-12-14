#include "theme.h"
#include "kernel.h"

Palette P;
int g_theme_index;
bool g_dark = true;

typedef struct
{
    const char *name;
    u32 bg, bg2, layer, layer2, layer3, line, text, text2, text3, accent;
    bool dark;
} ThemeDef;

static const ThemeDef k_themes[] = {
    {"Infinity Dark", 0x0B0D16, 0x05060C, 0x141824, 0x1A1F2E, 0x222839, 0x2A3145,
     0xF2F5FF, 0xA9B3CC, 0x6E7893, 0x7C6CFF, true},
    {"Infinity Light", 0xEEF2FF, 0xDCE4FA, 0xFFFFFF, 0xF7F9FF, 0xE9EEFF, 0xD3DCF0,
     0x17203A, 0x4B5878, 0x7A86A3, 0x4F46E5, false},
    {"Midnight Blue", 0x070B18, 0x03050D, 0x0F1730, 0x142041, 0x1B2A52, 0x24345F,
     0xE8EFFF, 0x9FB2D8, 0x66789B, 0x3E8BFF, true},
    {"Aurora", 0x06110E, 0x020906, 0x0C1F1A, 0x112A22, 0x17362C, 0x1F463A,
     0xE9FFF6, 0xA3CFC0, 0x6C9084, 0x33D6A6, true},
    {"Ember", 0x140A07, 0x0A0503, 0x21120C, 0x2A1810, 0x362015, 0x45291B,
     0xFFF1E8, 0xD9B4A2, 0x9C7A68, 0xFF7A45, true},
    {"Graphite", 0x101114, 0x08090B, 0x191B20, 0x20232A, 0x282C35, 0x343945,
     0xF4F5F7, 0xB2B7C2, 0x7B818F, 0x8B93A6, true},
    {"Paper", 0xF6F5F2, 0xE9E7E1, 0xFFFFFF, 0xFAF9F6, 0xF0EEE8, 0xDCD9D0,
     0x1B1B18, 0x565650, 0x8A8A82, 0x2F6F5E, false},
    {"Neon", 0x0A0012, 0x05000A, 0x16002A, 0x1E0039, 0x2A0050, 0x3A0A6B,
     0xFCE9FF, 0xC79BD8, 0x8E6A9C, 0xFF3DDA, true},
};

void theme_init(void) { theme_apply(0); }

int theme_count(void) { return (int)(sizeof(k_themes) / sizeof(k_themes[0])); }
const char *theme_name(int i)
{
    if (i < 0 || i >= theme_count())
        i = 0;
    return k_themes[i].name;
}

u32 accent_color(int i) { return k_themes[i < 0 ? 0 : i % theme_count()].accent; }

void theme_apply(int index)
{
    if (index < 0 || index >= theme_count())
        index = 0;
    g_theme_index = index;
    const ThemeDef *t = &k_themes[index];
    g_dark = t->dark;
    P.bg = t->bg | 0xFF000000u;
    P.bg2 = t->bg2 | 0xFF000000u;
    P.layer = t->layer | 0xFF000000u;
    P.layer2 = t->layer2 | 0xFF000000u;
    P.layer3 = t->layer3 | 0xFF000000u;
    P.line = (t->line & 0xFFFFFF) | (g_dark ? 0x55000000u : 0x30000000u);
    P.line_strong = (t->line & 0xFFFFFF) | 0xA0000000u;
    P.text = t->text | 0xFF000000u;
    P.text2 = t->text2 | 0xFF000000u;
    P.text3 = t->text3 | 0xFF000000u;
    P.accent = t->accent | 0xFF000000u;
    P.accent_hover = gfx_lerp(t->accent, 0xFFFFFF, 0.18);
    P.accent_soft = gfx_lerp(t->accent, t->bg, g_dark ? 0.82 : 0.86);
    P.accent_border = gfx_lerp(t->accent, t->bg, 0.55);
    P.ok = 0xFF2FBF71;
    P.warn = 0xFFE0A63C;
    P.bad = 0xFFE5484D;
    P.name = t->name;
}

void theme_cycle(void) { theme_apply((g_theme_index + 1) % theme_count()); }
