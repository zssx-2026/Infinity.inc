#include "svg.h"
#include "kernel.h"
#include "gfx.h"

#define SVG_MAX_SHAPES 16
#define SVG_MAX_POINTS 512
#define SVG_VIEW 24.0f

typedef struct
{
    u32 color;
    int first, count;
} SvgShape;

static float g_pts[SVG_MAX_POINTS][2];
static int g_npts;
static SvgShape g_shapes[SVG_MAX_SHAPES];
static int g_nshapes;

// ---- tiny helpers -------------------------------------------------------
static int hexval(char c)
{
    if (c >= '0' && c <= '9')
        return c - '0';
    if (c >= 'a' && c <= 'f')
        return c - 'a' + 10;
    if (c >= 'A' && c <= 'F')
        return c - 'A' + 10;
    return -1;
}

static u32 parse_color(const char *p)
{
    while (*p == ' ' || *p == '"' || *p == '\'')
        p++;
    if (*p == '#')
    {
        p++;
        u32 v = 0;
        for (int i = 0; i < 6 && hexval(*p) >= 0; i++)
            v = (v << 4) | (u32)hexval(*p++);
        return 0xFF000000u | v;
    }
    if (str_starts(p, "none"))
        return 0;
    return 0xFF000000u | 0x808080u;
}

static float num(const char **pp)
{
    // work through a local cursor: poking through **pp on every character
    // generated a bad address on one of the draws (char** aliasing)
    const char *p = *pp;
    while (*p == ' ' || *p == ',' || *p == '\n' || *p == '\t')
        p++;
    int sign = 1;
    if (*p == '-')
    {
        sign = -1;
        p++;
    }
    else if (*p == '+')
        p++;
    float v = 0;
    while (*p >= '0' && *p <= '9')
        v = v * 10 + (float)(*p++ - '0');
    if (*p == '.')
    {
        p++;
        float f = 0.1f;
        while (*p >= '0' && *p <= '9')
        {
            v += (float)(*p++ - '0') * f;
            f *= 0.1f;
        }
    }
    *pp = p;
    return v * (float)sign;
}

static void push(float x, float y)
{
    if (g_npts >= SVG_MAX_POINTS)
        return;
    g_pts[g_npts][0] = x;
    g_pts[g_npts][1] = y;
    g_npts++;
}

static void begin_shape(u32 color)
{
    if (g_nshapes >= SVG_MAX_SHAPES)
        return;
    g_shapes[g_nshapes].color = color;
    g_shapes[g_nshapes].first = g_npts;
    g_shapes[g_nshapes].count = 0;
}

static void end_shape(void)
{
    if (g_nshapes >= SVG_MAX_SHAPES)
        return;
    g_shapes[g_nshapes].count = g_npts - g_shapes[g_nshapes].first;
    if (g_shapes[g_nshapes].count >= 3)
        g_nshapes++;
    else
        g_npts = g_shapes[g_nshapes].first;
}

static void flatten_quad(float x0, float y0, float cx, float cy, float x1, float y1)
{
    for (int i = 1; i <= 8; i++)
    {
        float t = (float)i / 8.0f, u = 1.0f - t;
        push(u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1);
    }
}

static void flatten_cubic(float x0, float y0, float c1x, float c1y, float c2x, float c2y, float x1,
                          float y1)
{
    for (int i = 1; i <= 10; i++)
    {
        float t = (float)i / 10.0f, u = 1.0f - t;
        float a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        push(a * x0 + b * c1x + c * c2x + d * x1, a * y0 + b * c1y + c * c2y + d * y1);
    }
}

static void parse_path(const char *d, u32 color)
{
    float cx = 0, cy = 0, sx = 0, sy = 0;
    float last_cx = 0, last_cy = 0;
    char cmd = 0;
    begin_shape(color);
    while (*d)
    {
        while (*d == ' ' || *d == ',' || *d == '\n' || *d == '\t')
            d++;
        if ((*d >= 'A' && *d <= 'Z') || (*d >= 'a' && *d <= 'z'))
            cmd = *d++;
        else if (!cmd)
            break;
        int rel = (cmd >= 'a');
        char c = (char)(cmd | 0x20);
        if (c == 'm')
        {
            float x = num(&d), y = num(&d);
            cx = rel ? cx + x : x;
            cy = rel ? cy + y : y;
            sx = cx;
            sy = cy;
            push(cx, cy);
            cmd = rel ? 'l' : 'L';
        }
        else if (c == 'l')
        {
            float x = num(&d), y = num(&d);
            cx = rel ? cx + x : x;
            cy = rel ? cy + y : y;
            push(cx, cy);
        }
        else if (c == 'h')
        {
            float x = num(&d);
            cx = rel ? cx + x : x;
            push(cx, cy);
        }
        else if (c == 'v')
        {
            float y = num(&d);
            cy = rel ? cy + y : y;
            push(cx, cy);
        }
        else if (c == 'q')
        {
            float qx = num(&d), qy = num(&d), x = num(&d), y = num(&d);
            if (rel)
            {
                qx += cx;
                qy += cy;
                x += cx;
                y += cy;
            }
            flatten_quad(cx, cy, qx, qy, x, y);
            last_cx = qx;
            last_cy = qy;
            cx = x;
            cy = y;
        }
        else if (c == 'c')
        {
            float a = num(&d), b = num(&d), cc = num(&d), dd = num(&d), x = num(&d), y = num(&d);
            if (rel)
            {
                a += cx;
                b += cy;
                cc += cx;
                dd += cy;
                x += cx;
                y += cy;
            }
            flatten_cubic(cx, cy, a, b, cc, dd, x, y);
            last_cx = cc;
            last_cy = dd;
            cx = x;
            cy = y;
        }
        else if (c == 's')
        {
            float c2x = num(&d), c2y = num(&d), x = num(&d), y = num(&d);
            if (rel)
            {
                c2x += cx;
                c2y += cy;
                x += cx;
                y += cy;
            }
            // reflect the previous control point around the current one
            float c1x = 2 * cx - last_cx, c1y = 2 * cy - last_cy;
            flatten_cubic(cx, cy, c1x, c1y, c2x, c2y, x, y);
            last_cx = c2x;
            last_cy = c2y;
            cx = x;
            cy = y;
        }
        else if (c == 'z')
        {
            push(sx, sy);
            cx = sx;
            cy = sy;
        }
        else
            break;
    }
    end_shape();
}

static float attr_num(const char *attrs, const char *name)
{
    const char *p = attrs;
    usize n = strlen(name);
    while (*p)
    {
        if ((p == attrs || p[-1] == ' ' || p[-1] == '"') && strncmp(p, name, n) == 0 &&
            p[n] == '=')
        {
            p += n;
            while (*p == ' ' || *p == '=')
                p++;
            return num(&p);
        }
        p++;
    }
    return 0;
}

static const char *attr_str(const char *attrs, const char *name, char *out, usize cap)
{
    const char *p = attrs;
    usize n = strlen(name);
    while (*p)
    {
        if (strncmp(p, name, n) == 0)
        {
            p += n;
            while (*p == ' ' || *p == '=' || *p == '"')
                p++;
            usize k = 0;
            while (*p && *p != '"' && k + 1 < cap)
                out[k++] = *p++;
            out[k] = 0;
            return out;
        }
        p++;
    }
    out[0] = 0;
    return out;
}

static void parse_rect(const char *attrs, u32 color)
{
    float x = attr_num(attrs, "x"), y = attr_num(attrs, "y");
    float w = attr_num(attrs, "width"), h = attr_num(attrs, "height");
    begin_shape(color);
    push(x, y);
    push(x + w, y);
    push(x + w, y + h);
    push(x, y + h);
    end_shape();
}

static void parse_circle(const char *attrs, u32 color)
{
    float cx = attr_num(attrs, "cx"), cy = attr_num(attrs, "cy"), r = attr_num(attrs, "r");
    begin_shape(color);
    for (int i = 0; i < 24; i++)
    {
        // octagon-of-24 table is smoother than the 8 quadrants we have maths for
        static const float k_cos[8] = {1.0f, 0.92388f, 0.70711f, 0.38268f,
                                      0.0f, -0.38268f, -0.70711f, -0.92388f};
        static const float k_sin[8] = {0.0f, 0.38268f, 0.70711f, 0.92388f,
                                      1.0f, 0.92388f, 0.70711f, 0.38268f};
        int q = i % 8, half = (i / 8) & 1;
        float cs = k_cos[q], sn = k_sin[q];
        if (half)
        {
            cs = -cs;
            sn = -sn;
        }
        push(cx + r * cs, cy + r * sn);
    }
    end_shape();
}

// ---- rasteriser ---------------------------------------------------------
static bool inside(const SvgShape *sh, float x, float y)
{
    bool in = false;
    for (int i = 0, j = sh->count - 1; i < sh->count; j = i++)
    {
        const float *a = g_pts[sh->first + i];
        const float *b = g_pts[sh->first + j];
        if (((a[1] > y) != (b[1] > y)) &&
            (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1] + 1e-6f) + a[0]))
            in = !in;
    }
    return in;
}

static void parse_svg(const char *src)
{
    g_npts = 0;
    g_nshapes = 0;
    const char *p = src;
    while (*p)
    {
        if (*p != '<')
        {
            p++;
            continue;
        }
        const char *end = strchr(p, '>');
        if (!end)
            break;
        char tag[256];
        usize n = MIN((usize)(end - p - 1), sizeof tag - 1);
        memcpy(tag, p + 1, n);
        tag[n] = 0;

        char fill[24];
        attr_str(tag, "fill", fill, sizeof fill);
        u32 color = fill[0] ? parse_color(fill) : 0xFF808080u;

        if (str_starts(tag, "path"))
        {
            char d[512];
            attr_str(tag, " d", d, sizeof d);
            if (d[0] && color)
                parse_path(d, color);
        }
        else if (str_starts(tag, "circle"))
        {
            if (color)
                parse_circle(tag, color);
        }
        else if (str_starts(tag, "rect"))
        {
            if (color)
                parse_rect(tag, color);
        }
        p = end + 1;
    }
}

void svg_draw(Surface *s, Rect box, const char *src)
{
    if (!s || !src || box.w <= 0 || box.h <= 0)
        return;
    parse_svg(src);
    if (!g_nshapes)
        return;
    float sc = (float)MIN(box.w, box.h) / SVG_VIEW;
    i32 ox = box.x + (box.w - (i32)(SVG_VIEW * sc)) / 2;
    i32 oy = box.y + (box.h - (i32)(SVG_VIEW * sc)) / 2;
    static const float sub[4][2] = {{0.25f, 0.25f}, {0.75f, 0.25f}, {0.25f, 0.75f}, {0.75f, 0.75f}};

    for (i32 py = 0; py < box.h; py++)
    {
        if (py + box.y < 0 || py + box.y >= s->h)
            continue;
        u32 *row = s->px + (usize)(box.y + py) * s->stride;
        for (i32 px = 0; px < box.w; px++)
        {
            i32 dx = box.x + px;
            if (dx < 0 || dx >= s->w)
                continue;
            int cov = 0;
            u32 col = 0;
            for (int si = 0; si < 4; si++)
            {
                float fx = ((float)px + sub[si][0]) / sc;
                float fy = ((float)py + sub[si][1]) / sc;
                (void)ox;
                (void)oy;
                for (int k = 0; k < g_nshapes; k++)
                {
                    if (inside(&g_shapes[k], fx, fy))
                    {
                        col = g_shapes[k].color;
                        cov++;
                        break;
                    }
                }
            }
            if (!cov)
                continue;
            u32 dst = row[dx];
            u32 a = (u32)((cov * 255) / 4);
            u32 ia = 255 - a;
            u32 r = ((((col >> 16) & 0xFF) * a) + (((dst >> 16) & 0xFF) * ia)) / 255;
            u32 g = ((((col >> 8) & 0xFF) * a) + (((dst >> 8) & 0xFF) * ia)) / 255;
            u32 b = (((col & 0xFF) * a) + ((dst & 0xFF) * ia)) / 255;
            row[dx] = 0xFF000000u | (r << 16) | (g << 8) | b;
        }
    }
}
