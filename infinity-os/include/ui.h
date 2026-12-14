#pragma once

#include "gfx.h"
#include "font.h"
#include "theme.h"

typedef struct
{
    Surface *s;
    i32 mx, my;
    bool down, clicked;
    i32 key;
    const char *text;
    i32 wheel;
    bool shift, ctrl;
    i32 hot, active, focus;
    i32 next_id;
} Ui;

extern Ui U;

void ui_begin(Surface *s, i32 mx, i32 my, bool down, bool clicked, i32 key, const char *text,
              i32 wheel, int mods);
void ui_end(void);

static inline double ease_out(double t)
{
    double u = 1.0 - t;
    return 1.0 - u * u * u;
}

Rect ui_push(i32 x, i32 y);
bool ui_button(Rect r, const char *label, bool primary);
bool ui_button_ghost(Rect r, const char *label);
bool ui_icon_button(Rect r, const char *glyph, bool active);
void ui_label(i32 x, i32 y, const char *text, u32 color, i32 size);
void ui_label_rect(Rect r, const char *text, u32 color, i32 size, int align);
bool ui_toggle(i32 x, i32 y, i32 w, const char *label, const char *desc, bool *value);
bool ui_textfield(Rect r, char *buf, i32 cap, bool password, const char *placeholder);
bool ui_textfield_ex(Rect r, char *buf, i32 cap, bool password, const char *placeholder, i32 fixed_id);
void ui_focus(i32 id);
i32 ui_focused(void);
bool ui_slider(i32 x, i32 y, i32 w, i32 *value, i32 lo, i32 hi);
int ui_choices(i32 x, i32 y, i32 w, const char **items, i32 count, i32 sel, i32 cols);
void ui_card(Rect r);
void ui_progress(Rect r, double t);
void ui_divider(i32 x, i32 y, i32 w);
void ui_chip(Rect r, const char *label, bool on);
void ui_scroll_hint(i32 x, i32 y);

extern i32 g_ui_scale;
