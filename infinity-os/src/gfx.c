#include "gfx.h"
#include "kernel.h"

static Surface g_screen;
static bool g_fb_ok;

Surface *surface_new(i32 w, i32 h)
{
    Surface *s = kzalloc(sizeof(Surface));
    if (!s)
        return NULL;
    s->px = kzalloc((usize)w * h * 4);
    if (!s->px)
    {
        kfree(s);
        return NULL;
    }
    s->w = w;
    s->h = h;
    s->stride = w;
    return s;
}

void surface_free(Surface *s)
{
    if (!s)
        return;
    kfree(s->px);
    kfree(s);
}

void surface_clear(Surface *s, u32 color)
{
    for (i32 y = 0; y < s->h; y++)
    {
        u32 *row = s->px + (usize)y * s->stride;
        for (i32 x = 0; x < s->w; x++)
            row[x] = color;
    }
}

void fb_init(void *addr, u32 w, u32 h, u32 pitch, u32 bpp)
{
    if (!addr || bpp != 32)
    {
        g_fb_ok = false;
        return;
    }
    g_screen.px = addr;
    g_screen.w = (i32)w;
    g_screen.h = (i32)h;
    g_screen.stride = (i32)(pitch / 4);
    g_fb_ok = true;
    klog("[fb] %ux%u stride %u px\n", w, h, pitch / 4);
}

Surface *fb_screen(void) { return g_fb_ok ? &g_screen : NULL; }

void fb_present(Surface *src, Rect r)
{
    if (!g_fb_ok || !src)
        return;
    i32 x0 = MAX(0, r.x), y0 = MAX(0, r.y);
    i32 x1 = MIN(src->w, r.x + r.w), y1 = MIN(src->h, r.y + r.h);
    if (x1 <= x0 || y1 <= y0)
        return;
    usize n = (usize)(x1 - x0) * 4;
    for (i32 y = y0; y < y1; y++)
    {
        u32 *sp = src->px + (usize)y * src->stride + x0;
        u32 *dp = g_screen.px + (usize)y * g_screen.stride + x0;
        for (i32 x = 0; x < x1 - x0; x++)
            dp[x] = sp[x] | 0xFF000000u;
    }
    (void)n;
}

void gfx_fill(Surface *s, Rect r, u32 color)
{
    i32 x0 = MAX(0, r.x), y0 = MAX(0, r.y);
    i32 x1 = MIN(s->w, r.x + r.w), y1 = MIN(s->h, r.y + r.h);
    if (x1 <= x0 || y1 <= y0)
        return;
    u32 a = CA(color);
    if (a >= 255)
    {
        u32 c = color | 0xFF000000u;
        for (i32 y = y0; y < y1; y++)
        {
            u32 *row = s->px + (usize)y * s->stride;
            for (i32 x = x0; x < x1; x++)
                row[x] = c;
        }
    }
    else if (a)
    {
        for (i32 y = y0; y < y1; y++)
        {
            u32 *row = s->px + (usize)y * s->stride;
            for (i32 x = x0; x < x1; x++)
                row[x] = gfx_mix(row[x], color, a);
        }
    }
}

void gfx_fill_alpha(Surface *s, Rect r, u32 color, u32 alpha)
{
    gfx_fill(s, r, ARGB((CA(color) * alpha) >> 8, CR(color), CG(color), CB(color)));
}

void gfx_vgrad(Surface *s, Rect r, u32 top, u32 bot)
{
    i32 y0 = MAX(0, r.y), y1 = MIN(s->h, r.y + r.h);
    i32 x0 = MAX(0, r.x), x1 = MIN(s->w, r.x + r.w);
    if (x1 <= x0 || y1 <= y0)
        return;
    for (i32 y = y0; y < y1; y++)
    {
        double t = r.h > 1 ? (double)(y - r.y) / (double)(r.h - 1) : 0.0;
        u32 c = gfx_lerp(top, bot, t);
        u32 *row = s->px + (usize)y * s->stride;
        if (CA(c) >= 250)
            for (i32 x = x0; x < x1; x++)
                row[x] = c | 0xFF000000u;
        else
            for (i32 x = x0; x < x1; x++)
                row[x] = gfx_mix(row[x], c, CA(c));
    }
}

void gfx_hgrad(Surface *s, Rect r, u32 left, u32 right)
{
    i32 y0 = MAX(0, r.y), y1 = MIN(s->h, r.y + r.h);
    i32 x0 = MAX(0, r.x), x1 = MIN(s->w, r.x + r.w);
    for (i32 x = x0; x < x1; x++)
    {
        double t = r.w > 1 ? (double)(x - r.x) / (double)(r.w - 1) : 0.0;
        u32 c = gfx_lerp(left, right, t);
        for (i32 y = y0; y < y1; y++)
        {
            u32 *p = s->px + (usize)y * s->stride + x;
            *p = CA(c) >= 250 ? (c | 0xFF000000u) : gfx_mix(*p, c, CA(c));
        }
    }
}

// coverage of a rounded-rect corner pixel, 0..256
static inline u32 corner_cov(i32 px, i32 py, double cx, double cy, double r)
{
    double dx = (double)px + 0.5 - cx;
    double dy = (double)py + 0.5 - cy;
    double d2 = dx * dx + dy * dy;
    double d = fsqrt(d2);
    double cov = r - d + 0.5;
    if (cov <= 0)
        return 0;
    if (cov >= 1)
        return 256;
    return (u32)(cov * 256.0);
}

void gfx_round_alpha(Surface *s, Rect r, i32 radius, u32 color, u32 galpha)
{
    if (r.w <= 0 || r.h <= 0)
        return;
    i32 rad = MIN(radius, MIN(r.w, r.h) / 2);
    if (rad < 0)
        rad = 0;
    u32 ca = (((CA(color) + 1) * (galpha + 1)) >> 8);
    if (ca > 255)
        ca = 255;
    i32 y0 = MAX(0, r.y), y1 = MIN(s->h, r.y + r.h);
    i32 x0 = MAX(0, r.x), x1 = MIN(s->w, r.x + r.w);
    for (i32 y = y0; y < y1; y++)
    {
        u32 *row = s->px + (usize)y * s->stride;
        for (i32 x = x0; x < x1; x++)
        {
            u32 cov = 256;
            i32 lx = x - r.x, ly = y - r.y;
            if (rad > 0 && (lx < rad || lx >= r.w - rad) && (ly < rad || ly >= r.h - rad))
            {
                bool right = lx >= r.w - rad;
                bool bottom = ly >= r.h - rad;
                double ccx = right ? (double)(r.x + r.w - rad) : (double)(r.x + rad);
                double ccy = bottom ? (double)(r.y + r.h - rad) : (double)(r.y + rad);
                cov = corner_cov(x, y, ccx, ccy, (double)rad);
                if (!cov)
                    continue;
            }
            u32 a = (ca * cov) >> 8;
            if (a >= 255)
                row[x] = color | 0xFF000000u;
            else if (a)
                row[x] = gfx_mix(row[x], color, a);
        }
    }
}

void gfx_round(Surface *s, Rect r, i32 radius, u32 color)
{
    gfx_round_alpha(s, r, radius, color, 255);
}

void gfx_round_border(Surface *s, Rect r, i32 radius, i32 thick, u32 color)
{
    i32 rad = MIN(radius, MIN(r.w, r.h) / 2);
    // draw four edge strips + corner arcs by subtracting an inner rounded rect
    // simple approach: draw outer rounded rect then punch inner one with the
    // underlying pixels — expensive but only used for borders.
    // Instead: iterate the band pixels.
    i32 y0 = MAX(0, r.y), y1 = MIN(s->h, r.y + r.h);
    i32 x0 = MAX(0, r.x), x1 = MIN(s->w, r.x + r.w);
    u32 a = CA(color);
    for (i32 y = y0; y < y1; y++)
    {
        u32 *row = s->px + (usize)y * s->stride;
        i32 ly = y - r.y;
        bool in_top = ly < thick, in_bot = ly >= r.h - thick;
        for (i32 x = x0; x < x1; x++)
        {
            i32 lx = x - r.x;
            bool in_left = lx < thick, in_right = lx >= r.w - thick;
            u32 cov = 256;
            bool near_corner = rad > 0 && (lx < rad || lx >= r.w - rad) && (ly < rad || ly >= r.h - rad);
            if (near_corner)
            {
                bool right = lx >= r.w - rad;
                bool bottom = ly >= r.h - rad;
                double ccx = right ? (double)(r.x + r.w - rad) : (double)(r.x + rad);
                double ccy = bottom ? (double)(r.y + r.h - rad) : (double)(r.y + rad);
                u32 outer = corner_cov(x, y, ccx, ccy, (double)rad + thick);
                u32 inner = corner_cov(x, y, ccx, ccy, (double)(rad - thick) + 0.0);
                if (outer <= inner)
                    continue;
                cov = outer - inner;
            }
            else if (!(in_top || in_bot || in_left || in_right))
                continue;
            u32 aa = (a * cov) >> 8;
            if (aa >= 255)
                row[x] = color | 0xFF000000u;
            else if (aa)
                row[x] = gfx_mix(row[x], color, aa);
        }
    }
}

void gfx_shadow(Surface *s, Rect r, i32 radius, i32 blur, i32 dy, u32 color)
{
    // cheap soft shadow: a few expanding rounded rects with low alpha
    u32 a0 = CA(color);
    i32 layers = MIN(blur, 6);
    i32 step = MAX(1, blur / layers);
    for (i32 i = blur; i > 0; i -= step)
    {
        Rect rr = {r.x - i, r.y - i + dy, r.w + 2 * i, r.h + 2 * i};
        u32 a = (u32)((double)a0 * 0.10 * (1.0 - (double)i / (double)(blur + 1)));
        if (a > 6)
            gfx_round_alpha(s, rr, radius + i, color, a);
    }
    for (i32 i = 0; i < 3; i++)
    {
        Rect rr = {r.x - i, r.y - i + dy, r.w + 2 * i, r.h + 2 * i};
        gfx_round_alpha(s, rr, radius + i, color, (u32)(a0 * 0.22));
    }
}

void gfx_vline(Surface *s, i32 x, i32 y0, i32 y1, u32 color)
{
    gfx_fill(s, (Rect){x, y0, 1, y1 - y0}, color);
}

void gfx_hline(Surface *s, i32 x0, i32 x1, i32 y, u32 color)
{
    gfx_fill(s, (Rect){x0, y, x1 - x0, 1}, color);
}

void gfx_line(Surface *s, i32 x0, i32 y0, i32 x1, i32 y1, u32 color)
{
    i32 dx = x1 - x0, dy = y1 - y0;
    i32 steps = MAX(dx < 0 ? -dx : dx, dy < 0 ? -dy : dy);
    if (steps == 0)
    {
        gfx_fill(s, (Rect){x0, y0, 1, 1}, color);
        return;
    }
    for (i32 i = 0; i <= steps; i++)
    {
        i32 x = x0 + dx * i / steps, y = y0 + dy * i / steps;
        gfx_fill(s, (Rect){x, y, 1, 1}, color);
    }
}

void gfx_circle(Surface *s, i32 cx, i32 cy, i32 r, u32 color)
{
    for (i32 y = -r; y <= r; y++)
    {
        i32 w = (i32)fsqrt((double)(r * r - y * y));
        gfx_fill(s, (Rect){cx - w, cy + y, 2 * w, 1}, color);
    }
}

void gfx_blit(Surface *dst, i32 dx, i32 dy, Surface *src)
{
    gfx_blit_clip(dst, dx, dy, src, (Rect){0, 0, dst->w, dst->h});
}

void gfx_blit_clip(Surface *dst, i32 dx, i32 dy, Surface *src, Rect clip)
{
    Rect dc = {dx, dy, src->w, src->h};
    Rect ov = rect_overlap(rect_overlap(dc, clip), (Rect){0, 0, dst->w, dst->h});
    if (ov.w <= 0 || ov.h <= 0)
        return;
    for (i32 y = 0; y < ov.h; y++)
    {
        i32 sy = ov.y + y - dy;
        u32 *sp = src->px + (usize)sy * src->stride + (ov.x - dx);
        u32 *dp = dst->px + (usize)(ov.y + y) * dst->stride + ov.x;
        for (i32 x = 0; x < ov.w; x++)
            dp[x] = sp[x] | 0xFF000000u;
    }
}

void gfx_blit_alpha(Surface *dst, i32 dx, i32 dy, Surface *src, u32 alpha)
{
    if (alpha == 0)
        return;
    for (i32 y = 0; y < src->h; y++)
    {
        i32 ty = dy + y;
        if (ty < 0 || ty >= dst->h)
            continue;
        u32 *sp = src->px + (usize)y * src->stride;
        u32 *dp = dst->px + (usize)ty * dst->stride;
        for (i32 x = 0; x < src->w; x++)
        {
            i32 tx = dx + x;
            if (tx < 0 || tx >= dst->w)
                continue;
            dp[tx] = gfx_mix(dp[tx], sp[x], (alpha * (sp[x] >> 24)) >> 8);
        }
    }
}

void gfx_blit_scaled(Surface *dst, Rect dr, Surface *src)
{
    if (dr.w <= 0 || dr.h <= 0 || src->w <= 0 || src->h <= 0)
        return;
    for (i32 y = 0; y < dr.h; y++)
    {
        i32 ty = dr.y + y;
        if (ty < 0 || ty >= dst->h)
            continue;
        i32 sy = y * src->h / dr.h;
        u32 *sp = src->px + (usize)sy * src->stride;
        u32 *dp = dst->px + (usize)ty * dst->stride;
        for (i32 x = 0; x < dr.w; x++)
        {
            i32 tx = dr.x + x;
            if (tx < 0 || tx >= dst->w)
                continue;
            i32 sx = x * src->w / dr.w;
            dp[tx] = sp[sx] | 0xFF000000u;
        }
    }
}

void gfx_scrim(Surface *s, Rect r, u32 color, u32 top_alpha, u32 bot_alpha)
{
    i32 y0 = MAX(0, r.y), y1 = MIN(s->h, r.y + r.h);
    for (i32 y = y0; y < y1; y++)
    {
        double t = r.h > 1 ? (double)(y - r.y) / (double)(r.h - 1) : 0.0;
        u32 a = (u32)(top_alpha + (bot_alpha - (i32)top_alpha) * t);
        u32 c = ARGB(a, CR(color), CG(color), CB(color));
        gfx_fill(s, (Rect){r.x, y, r.w, 1}, c);
    }
}
