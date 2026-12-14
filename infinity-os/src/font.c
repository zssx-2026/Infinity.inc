#include "font.h"
#include "kernel.h"

#include "payload.h"

static Font g_fonts[4];
static bool g_fonts_ready;

static void font_load(Font *f, const u8 *data)
{
    if (!data || memcmp(data, "IFON", 4) != 0)
        return;
    const u32 *h = (const u32 *)(data + 4);
    f->size = (i32)h[1];
    f->line_height = (i32)h[2];
    f->ascent = (i32)h[3];
    f->count = (i32)h[4];
    f->glyphs = (const Glyph *)(data + 4 + 5 * 4);
    f->pixels = data + 4 + 5 * 4 + (usize)f->count * 28;
}

static void fonts_ready(void)
{
    if (g_fonts_ready)
        return;
    font_load(&g_fonts[0], payload_find("font13", NULL));
    font_load(&g_fonts[1], payload_find("font15", NULL));
    font_load(&g_fonts[2], payload_find("font19", NULL));
    font_load(&g_fonts[3], payload_find("font27", NULL));
    g_fonts_ready = true;
    klog("[font] %d/%d/%d/%d glyphs\n", g_fonts[0].count, g_fonts[1].count, g_fonts[2].count,
         g_fonts[3].count);
}

Font *font_get(i32 size)
{
    fonts_ready();
    if (size <= 13)
        return &g_fonts[0];
    if (size <= 15)
        return &g_fonts[1];
    if (size <= 19)
        return &g_fonts[2];
    return &g_fonts[3];
}

const Glyph *font_glyph(Font *f, u32 cp)
{
    i32 lo = 0, hi = f->count - 1;
    while (lo <= hi)
    {
        i32 mid = (lo + hi) / 2;
        if ((u32)f->glyphs[mid].cp == cp)
            return &f->glyphs[mid];
        if ((u32)f->glyphs[mid].cp < cp)
            lo = mid + 1;
        else
            hi = mid - 1;
    }
    return NULL;
}

i32 text_h(Font *f) { return f->line_height; }

i32 text_w(Font *f, const char *s)
{
    i32 w = 0;
    const char *p = s;
    while (*p)
    {
        u32 cp = utf8_next(&p);
        const Glyph *g = font_glyph(f, cp);
        w += g ? g->adv : f->size / 2;
    }
    return w;
}

i32 text_w_limited(Font *f, const char *s, i32 maxw)
{
    i32 w = 0;
    const char *p = s;
    while (*p)
    {
        const char *q = p;
        u32 cp = utf8_next(&p);
        const Glyph *g = font_glyph(f, cp);
        i32 a = g ? g->adv : f->size / 2;
        if (maxw > 0 && w + a > maxw)
            return w;
        w += a;
        (void)q;
    }
    return w;
}

static void text_draw(Surface *s, Font *f, i32 x, i32 y, u32 color, u32 alpha, const char *str)
{
    if (!f->count)
        return;
    i32 base = y + f->ascent;
    u32 cr = CR(color), cg = CG(color), cb = CB(color);
    u32 total_a = (CA(color) * alpha) >> 8;
    const char *p = str;
    i32 pen = x;
    while (*p)
    {
        u32 cp = utf8_next(&p);
        const Glyph *g = font_glyph(f, cp);
        if (!g)
            continue;
        if (g->w > 0 && g->h > 0)
        {
            i32 gx = pen + g->bx;
            i32 gy = base - g->by;
            for (i32 ry = 0; ry < g->h; ry++)
            {
                i32 ty = gy + ry;
                if (ty < 0 || ty >= s->h)
                    continue;
                u32 *row = s->px + (usize)ty * s->stride;
                const u8 *src = f->pixels + g->off + (usize)ry * g->w;
                for (i32 rx = 0; rx < g->w; rx++)
                {
                    u32 cov = src[rx];
                    if (!cov)
                        continue;
                    i32 tx = gx + rx;
                    if (tx < 0 || tx >= s->w)
                        continue;
                    u32 a = (cov * total_a) >> 8;
                    if (a >= 250)
                        row[tx] = ARGB(255, cr, cg, cb);
                    else if (a)
                        row[tx] = gfx_mix(row[tx], ARGB(255, cr, cg, cb), a);
                }
            }
        }
        pen += g->adv;
    }
}

void text(Surface *s, Font *f, i32 x, i32 y, u32 color, const char *str)
{
    text_draw(s, f, x, y, color, CA(color) ? CA(color) : 255, str);
}

void text_a(Surface *s, Font *f, i32 x, i32 y, u32 color, u32 alpha, const char *str)
{
    text_draw(s, f, x, y, color, alpha, str);
}

void text_bold(Surface *s, Font *f, i32 x, i32 y, u32 color, const char *str)
{
    text_a(s, f, x, y, color, 255, str);
    text_a(s, f, x + 1, y, color, 160, str);
}

void text_center(Surface *s, Font *f, Rect box, u32 color, const char *str)
{
    i32 w = text_w(f, str);
    i32 x = box.x + (box.w - w) / 2;
    i32 y = box.y + (box.h - f->line_height) / 2;
    text_a(s, f, x, y, color, 255, str);
}

void text_right(Surface *s, Font *f, Rect box, u32 color, const char *str)
{
    i32 w = text_w(f, str);
    i32 x = box.x + box.w - w;
    i32 y = box.y + (box.h - f->line_height) / 2;
    text_a(s, f, x, y, color, 255, str);
}

void text_clip(Surface *s, Font *f, i32 x, i32 y, u32 color, i32 maxw, const char *str)
{
    i32 w = text_w(f, str);
    if (maxw > 0 && w > maxw)
    {
        char buf[256];
        usize n = 0;
        const char *p = str;
        i32 used = 0;
        while (*p && n < sizeof(buf) - 4)
        {
            const char *q = p;
            u32 cp = utf8_next(&p);
            const Glyph *g = font_glyph(f, cp);
            i32 a = g ? g->adv : f->size / 2;
            if (used + a > maxw - f->size / 2)
                break;
            usize cl = (usize)(p - q);
            memcpy(buf + n, q, cl);
            n += cl;
            used += a;
        }
        buf[n++] = '.';
        buf[n++] = '.';
        buf[n] = 0;
        text_a(s, f, x, y, color, 255, buf);
        return;
    }
    text_a(s, f, x, y, color, 255, str);
}
