#pragma once

#include "gfx.h"

typedef struct
{
    i32 cp, w, h, bx, by, adv;
    u32 off;
} Glyph;

typedef struct
{
    i32 size, line_height, ascent, count;
    const Glyph *glyphs;
    const u8 *pixels;
} Font;

Font *font_get(i32 size);
const Glyph *font_glyph(Font *f, u32 cp);
i32 text_w(Font *f, const char *s);
i32 text_h(Font *f);
void text(Surface *s, Font *f, i32 x, i32 y, u32 color, const char *str);
void text_a(Surface *s, Font *f, i32 x, i32 y, u32 color, u32 alpha, const char *str);
void text_bold(Surface *s, Font *f, i32 x, i32 y, u32 color, const char *str);
void text_center(Surface *s, Font *f, Rect box, u32 color, const char *str);
void text_right(Surface *s, Font *f, Rect box, u32 color, const char *str);
void text_clip(Surface *s, Font *f, i32 x, i32 y, u32 color, i32 maxw, const char *str);
i32 text_w_limited(Font *f, const char *s, i32 maxw);
