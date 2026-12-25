#include "ui.h"
#include "kernel.h"
#include "sys.h"

Ui U;
i32 g_ui_scale = 1;

static i32 g_edit_id;
static i32 g_caret;
static i32 g_caret_owner = -1;

void ui_begin(Surface *s, i32 mx, i32 my, bool down, bool clicked, i32 key, const char *text,
              i32 wheel, int mods)
{
    U.s = s;
    U.mx = mx;
    U.my = my;
    U.down = down;
    U.clicked = clicked;
    U.key = key;
    U.text = text;
    U.wheel = wheel;
    U.shift = (mods & 1) != 0;
    U.ctrl = (mods & 2) != 0;
    U.next_id = 1;
    U.hot = 0;
    g_ui_scale = 1;
}

void ui_end(void)
{
    if (!U.down)
        U.active = 0;
}

Rect ui_push(i32 x, i32 y)
{
    Rect r = {x, y, 0, 0};
    return r;
}

static bool hit(Rect r) { return rect_has(r, U.mx, U.my); }

void ui_card(Rect r)
{
    u32 base = (P.layer & 0xFFFFFF) | 0xF2000000u;
    gfx_shadow(U.s, r, 14, 18, 6, (g_dark ? 0x40000000u : 0x22000000u));
    gfx_round(U.s, r, 14, base);
    gfx_round_border(U.s, r, 14, 1, P.line);
}

bool ui_button(Rect r, const char *label, bool primary)
{
    i32 id = U.next_id++;
    bool over = hit(r);
    if (over)
        U.hot = id;
    if (over && U.clicked)
        U.active = id;
    bool fired = over && U.clicked;

    u32 bg = primary ? P.accent : (P.layer2 & 0xFFFFFF) | 0xE6000000u;
    if (primary && over)
        bg = P.accent_hover;
    if (!primary && over)
        bg = (P.layer3 & 0xFFFFFF) | 0xF0000000u;
    if (!primary)
    {
        gfx_round_border(U.s, r, 10, 1, P.line_strong);
        gfx_round(U.s, r, 10, bg);
    }
    else
        gfx_round(U.s, r, 10, bg);

    Font *f = font_get(15);
    u32 fg = primary ? 0xFFFFFFFF : P.text;
    text_center(U.s, f, r, fg, label);
    return fired;
}

bool ui_button_ghost(Rect r, const char *label)
{
    bool over = hit(r);
    if (over)
        gfx_round(U.s, r, 8, (P.layer3 & 0xFFFFFF) | 0x88000000u);
    Font *f = font_get(15);
    text_center(U.s, f, r, over ? P.text : P.text2, label);
    return over && U.clicked;
}

bool ui_icon_button(Rect r, const char *glyph, bool active)
{
    bool over = hit(r);
    u32 bg = active ? ((P.accent & 0xFFFFFF) | 0x33000000u) : (over ? ((P.layer3 & 0xFFFFFF) | 0x99000000u) : 0);
    if (bg)
        gfx_round(U.s, r, 10, bg);
    Font *f = font_get(15);
    text_center(U.s, f, r, active ? P.accent : P.text2, glyph);
    return over && U.clicked;
}

void ui_label(i32 x, i32 y, const char *str, u32 color, i32 size)
{
    Font *f = font_get(size);
    text(U.s, f, x, y, color, str);
}

void ui_label_rect(Rect r, const char *str, u32 color, i32 size, int align)
{
    Font *f = font_get(size);
    i32 y = r.y + (r.h - f->line_height) / 2;
    if (align == 0)
        text(U.s, f, r.x, y, color, str);
    else if (align == 1)
        text_center(U.s, f, r, color, str);
    else
        text_right(U.s, f, r, color, str);
}

void ui_divider(i32 x, i32 y, i32 w)
{
    gfx_fill(U.s, (Rect){x, y, w, 1}, P.line);
}

bool ui_toggle(i32 x, i32 y, i32 w, const char *label, const char *desc, bool *value)
{
    Rect row = {x, y, w, desc ? 56 : 44};
    bool over = hit(row);
    if (over)
        gfx_round(U.s, row, 10, (P.layer3 & 0xFFFFFF) | 0x66000000u);

    Font *f15 = font_get(15);
    text(U.s, f15, x + 12, y + (desc ? 8 : 12), P.text, label);
    if (desc)
        text(U.s, font_get(13), x + 12, y + 30, P.text3, desc);

    Rect track = {x + w - 60, y + (row.h - 26) / 2, 48, 26};
    u32 off = g_dark ? 0x33FFFFFFu : 0x33000000u;
    gfx_round(U.s, track, 13, *value ? P.accent : off);
    Rect knob = {track.x + (*value ? 24 : 2), track.y + 2, 22, 22};
    gfx_round(U.s, knob, 11, RGB(255, 255, 255));

    if (over && U.clicked)
    {
        *value = !*value;
        return true;
    }
    return false;
}

bool ui_textfield_ex(Rect r, char *buf, i32 cap, bool password, const char *placeholder,
                     i32 fixed_id)
{
    i32 id = fixed_id ? fixed_id : U.next_id++;
    bool over = hit(r);
    if (over && U.clicked && U.focus != id)
    {
        U.focus = id;
        g_edit_id = id;
        g_caret_owner = id;
        g_caret = (i32)strlen(buf);
    }
    bool focused = (U.focus == id);
    bool changed = false;
    // gaining focus puts the caret at the end of the existing text instead of
    // at column 0, which used to prepend every new keystroke
    if (focused && g_caret_owner != id)
    {
        g_caret_owner = id;
        g_edit_id = id;
        g_caret = (i32)strlen(buf);
    }

    u32 bg = (P.layer2 & 0xFFFFFF) | 0xE8000000u;
    gfx_round(U.s, r, 10, bg);
    gfx_round_border(U.s, r, 10, focused ? 2 : 1, focused ? P.accent : P.line_strong);

    Font *f = font_get(15);
    i32 pad = 12;
    i32 tx = r.x + pad;
    i32 ty = r.y + (r.h - f->line_height) / 2;
    i32 len = (i32)strlen(buf);

    if (focused)
    {
        if (U.text && *U.text && len < cap - 1)
        {
            for (const char *p = U.text; *p && len < cap - 1; p++)
            {
                if (g_caret >= len)
                {
                    buf[len] = *p;
                    buf[len + 1] = 0;
                }
                else
                {
                    memmove(buf + g_caret + 1, buf + g_caret, (usize)(len - g_caret) + 1);
                    buf[g_caret] = *p;
                }
                len++;
                g_caret++;
            }
            changed = true;
        }
        if (U.key == KEY_BACKSPACE && g_caret > 0)
        {
            memmove(buf + g_caret - 1, buf + g_caret, (usize)(len - g_caret) + 1);
            g_caret--;
            len--;
            changed = true;
        }
        else if (U.key == KEY_DELETE && g_caret < len)
        {
            memmove(buf + g_caret, buf + g_caret + 1, (usize)(len - g_caret));
            len--;
            changed = true;
        }
        else if (U.key == KEY_LEFT && g_caret > 0)
            g_caret--;
        else if (U.key == KEY_RIGHT && g_caret < len)
            g_caret++;
        else if (U.key == KEY_HOME)
            g_caret = 0;
        else if (U.key == KEY_END)
            g_caret = len;
    }
    if (focused)
        g_caret = CLAMP(g_caret, 0, len);

    if (password)
    {
        char dots[128];
        i32 n = MIN(len, 127);
        for (i32 i = 0; i < n; i++)
            dots[i] = '*';
        dots[n] = 0;
        if (n)
            text(U.s, f, tx, ty, P.text, dots);
        else if (!focused)
            text(U.s, f, tx, ty, P.text3, placeholder ? placeholder : "");
    }
    else if (len)
        text_clip(U.s, f, tx, ty, P.text, r.w - 2 * pad, buf);
    else if (!focused)
        text(U.s, f, tx, ty, P.text3, placeholder ? placeholder : "");

    if (focused)
    {
        i32 cw = 0;
        for (i32 i = 0; i < g_caret && i < len; i++)
        {
            char tmp[2] = {buf[i], 0};
            cw += text_w(f, tmp);
        }
        gfx_fill(U.s, (Rect){tx + cw, ty + 2, 1, f->line_height - 4}, P.accent);
    }
    return changed;
}

bool ui_textfield(Rect r, char *buf, i32 cap, bool password, const char *placeholder)
{
    return ui_textfield_ex(r, buf, cap, password, placeholder, 0);
}

void ui_focus(i32 id)
{
    // caret placement is decided by the field when it gains focus, so this
    // only records the focus change
    U.focus = id;
}

i32 ui_focused(void) { return U.focus; }

bool ui_slider(i32 x, i32 y, i32 w, i32 *value, i32 lo, i32 hi)
{
    Rect r = {x, y, w, 28};
    bool over = hit(r);
    double t = (double)(*value - lo) / (double)(hi - lo);
    i32 ky = y + 14;
    gfx_round(U.s, (Rect){x, ky - 2, w, 4}, 2, (P.line_strong & 0xFFFFFF) | 0x66000000u);
    gfx_round(U.s, (Rect){x, ky - 2, (i32)(w * t), 4}, 2, P.accent);
    Rect knob = {x + (i32)(w * t) - 8, ky - 9, 17, 17};
    gfx_shadow(U.s, knob, 8, 8, 1, 0x50000000u);
    gfx_round(U.s, knob, 8, RGB(255, 255, 255));

    bool changed = false;
    if (U.down && (over || U.active == U.next_id))
    {
        U.active = U.next_id;
        i32 nx = CLAMP(U.mx, x, x + w);
        i32 nv = lo + (i32)((double)(nx - x) / (double)w * (hi - lo) + 0.5);
        if (nv != *value)
        {
            *value = nv;
            changed = true;
        }
    }
    U.next_id++;
    return changed;
}

int ui_choices(i32 x, i32 y, i32 w, const char **items, i32 count, i32 sel, i32 cols)
{
    i32 gap = 8;
    i32 cw = (w - gap * (cols - 1)) / cols;
    i32 ch = 38;
    int result = sel;
    for (i32 i = 0; i < count; i++)
    {
        i32 cx = x + (i % cols) * (cw + gap);
        i32 cy = y + (i / cols) * (ch + gap);
        Rect r = {cx, cy, cw, ch};
        bool over = hit(r);
        bool on = (i == sel);
        u32 bg = on ? P.accent_soft : ((P.layer2 & 0xFFFFFF) | 0xD0000000u);
        if (over && !on)
            bg = (P.layer3 & 0xFFFFFF) | 0xE0000000u;
        gfx_round(U.s, r, 10, bg);
        gfx_round_border(U.s, r, 10, 1, on ? P.accent_border : P.line);
        text_center(U.s, font_get(15), r, on ? P.accent : P.text2, items[i]);
        if (over && U.clicked)
            result = i;
    }
    return result;
}

void ui_progress(Rect r, double t)
{
    gfx_round(U.s, r, r.h / 2, (P.line_strong & 0xFFFFFF) | 0x55000000u);
    if (t > 0.001)
    {
        Rect fill = {r.x, r.y, (i32)(r.w * t), r.h};
        if (fill.w < r.h)
            fill.w = r.h;
        gfx_round(U.s, fill, r.h / 2, P.accent);
        Rect glow = {fill.x, r.y, fill.w, r.h / 2};
        gfx_round(U.s, glow, r.h / 4, (P.accent_hover & 0xFFFFFF) | 0x33000000u);
    }
}

void ui_chip(Rect r, const char *label, bool on)
{
    u32 bg = on ? P.accent_soft : ((P.layer2 & 0xFFFFFF) | 0xB0000000u);
    gfx_round(U.s, r, r.h / 2, bg);
    gfx_round_border(U.s, r, r.h / 2, 1, on ? P.accent_border : P.line);
    text_center(U.s, font_get(13), r, on ? P.accent : P.text2, label);
}

void ui_scroll_hint(i32 x, i32 y)
{
    (void)x;
    (void)y;
}
