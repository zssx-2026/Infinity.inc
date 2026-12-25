#include "svg.h"
#include "kernel.h"
#include "gfx.h"

// Icon artwork on a 24x24 grid. Shapes are simple solid fills so the built-in
// rasteriser can draw them without a full SVG engine.
static const char *const k_icons[] = {
    // 0 Files - Material "folder"
    "<path fill=\"#F5B23E\" d=\"M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z\"/>",
    // 1 Terminal - Material "code" silhouette
    "<path fill=\"#1F2430\" d=\"M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z\"/>",
    // 2 Settings - Material "settings"
    "<path fill=\"#5B6577\" d=\"M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z\"/>",
    // 3 Editor - Material "description"
    "<path fill=\"#4C8BF5\" d=\"M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z\"/>",
    // 4 Monitor - Material "desktop_windows"
    "<path fill=\"#3C4657\" d=\"M21 2H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H3V4h18v12z\"/>",
    // 5 Calculator - Material "calculate"
    "<path fill=\"#4C8BF5\" d=\"M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM8 7h8v2H8V7zm0 4h2v2H8v-2zm0 4h2v2H8v-2zm4-4h2v2h-2v-2zm0 4h2v2h-2v-2zm4-4h2v6h-2v-6z\"/>",
    // 6 About - Material "info"
    "<path fill=\"#4C8BF5\" d=\"M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z\"/>",
    // 7 Store - Material "storefront"
    "<path fill=\"#2FA36B\" d=\"M21.9 8.89l-1.05-4.37c-.22-.9-1-1.52-1.91-1.52H5.05c-.9 0-1.69.62-1.91 1.52L2.1 8.89c-.24.99-.18 2.03.16 2.96V19c0 1.1.9 2 2 2h15.5c1.1 0 2-.9 2-2v-7.15c.33-.93.39-1.97.14-2.96zM12 5.52l1 3.5h-2l1-3.5zm-5.2.5h2.6l-1 3.5H5.1l1.7-3.5zm-1.5 13.5v-7h13v7H5.3z\"/>",
};

// window caption glyphs, also Material artwork
static const char *const k_caption[] = {
    "<path fill=\"#000000\" d=\"M6 19h12v2H6z\"/>",
    "<path fill=\"#000000\" d=\"M18 4H6c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H6V6h12v12z\"/>",
    "<path fill=\"#000000\" d=\"M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z\"/>",
};

Surface *caption_glyph(int kind, i32 size)
{
    static Surface *cache[3];
    static i32 cached;
    if (kind < 0 || kind > 2)
        return NULL;
    if (cache[kind] && cached == size)
        return cache[kind];
    if (cache[kind])
        surface_free(cache[kind]);
    Surface *s = surface_new(size, size);
    if (!s)
        return NULL;
    for (i32 y = 0; y < size; y++)
        fill_u32(s->px + (usize)y * s->stride, 0x00000000u, (usize)size);
    svg_draw(s, (Rect){0, 0, size, size}, k_caption[kind]);
    cache[kind] = s;
    cached = size;
    return s;
}

static Surface *g_cache[8];
static i32 g_cache_size[8];

Surface *icon_for_app(int app, i32 size)
{
    if (app < 0 || app >= (int)(sizeof(k_icons) / sizeof(k_icons[0])))
        return NULL;
    if (g_cache[app] && g_cache_size[app] == size)
        return g_cache[app];
    if (g_cache[app])
    {
        surface_free(g_cache[app]);
        g_cache[app] = NULL;
    }
    Surface *s = surface_new(size, size);
    if (!s)
        return NULL;
    for (i32 y = 0; y < size; y++)
        fill_u32(s->px + (usize)y * s->stride, 0x00000000u, (usize)size);
    svg_draw(s, (Rect){0, 0, size, size}, k_icons[app]);
    g_cache[app] = s;
    g_cache_size[app] = size;
    return s;
}
