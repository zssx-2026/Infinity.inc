#pragma once

#include "kernel.h"

#define ARGB(a, r, g, b) ((u32)((((u32)(a)) << 24) | (((u32)(r)) << 16) | (((u32)(g)) << 8) | ((u32)(b))))
#define RGB(r, g, b) ARGB(255, r, g, b)
#define CA(c) (((c) >> 24) & 0xFF)
#define CR(c) (((c) >> 16) & 0xFF)
#define CG(c) (((c) >> 8) & 0xFF)
#define CB(c) ((c) & 0xFF)

typedef struct
{
    u32 *px;
    i32 w, h, stride;
} Surface;

static inline u32 gfx_mix(u32 dst, u32 src, u32 a)
{
    if (a == 0)
        return dst;
    if (a >= 255)
        return src | 0xFF000000u;
    u32 ia = 255 - a;
    u32 r = (CR(src) * a + CR(dst) * ia) >> 8;
    u32 g = (CG(src) * a + CG(dst) * ia) >> 8;
    u32 b = (CB(src) * a + CB(dst) * ia) >> 8;
    return ARGB(255, r, g, b);
}

static inline u32 gfx_lerp(u32 a, u32 b, double t)
{
    if (t <= 0)
        return a;
    if (t >= 1)
        return b;
    int ar = (int)CR(a), ag = (int)CG(a), ab = (int)CB(a), aa = (int)CA(a);
    int br = (int)CR(b), bg = (int)CG(b), bb = (int)CB(b), ba = (int)CA(b);
    int r = (int)(ar + (br - ar) * t);
    int g = (int)(ag + (bg - ag) * t);
    int bl = (int)(ab + (bb - ab) * t);
    int al = (int)(aa + (ba - aa) * t);
    return ARGB(al, r, g, bl);
}

Surface *surface_new(i32 w, i32 h);
void surface_free(Surface *s);
void surface_clear(Surface *s, u32 color);

void fb_init(void *addr, u32 w, u32 h, u32 pitch, u32 bpp);
Surface *fb_screen(void);
void fb_present(Surface *src, Rect r);

void gfx_fill(Surface *s, Rect r, u32 color);
void gfx_fill_alpha(Surface *s, Rect r, u32 color, u32 alpha);
void gfx_vgrad(Surface *s, Rect r, u32 top, u32 bot);
void gfx_hgrad(Surface *s, Rect r, u32 left, u32 right);
void gfx_round(Surface *s, Rect r, i32 radius, u32 color);
void gfx_round_alpha(Surface *s, Rect r, i32 radius, u32 color, u32 alpha);
void gfx_round_border(Surface *s, Rect r, i32 radius, i32 thick, u32 color);
void gfx_shadow(Surface *s, Rect r, i32 radius, i32 blur, i32 dy, u32 color);
void gfx_vline(Surface *s, i32 x, i32 y0, i32 y1, u32 color);
void gfx_hline(Surface *s, i32 x0, i32 x1, i32 y, u32 color);
void gfx_line(Surface *s, i32 x0, i32 y0, i32 x1, i32 y1, u32 color);
void gfx_circle(Surface *s, i32 cx, i32 cy, i32 r, u32 color);
void gfx_blit(Surface *dst, i32 dx, i32 dy, Surface *src);
void gfx_blit_clip(Surface *dst, i32 dx, i32 dy, Surface *src, Rect clip);
void gfx_blit_alpha(Surface *dst, i32 dx, i32 dy, Surface *src, u32 alpha);
void gfx_blit_scaled(Surface *dst, Rect dr, Surface *src);
void gfx_scrim(Surface *s, Rect r, u32 color, u32 top_alpha, u32 bot_alpha);
